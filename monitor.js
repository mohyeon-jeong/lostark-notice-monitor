// 로스트아크 공지사항 키워드 모니터
// - 의존성 없음 (Node.js 18 이상, 내장 fetch 사용)
// - 실행: node monitor.js        (계속 실행, INTERVAL_MIN 분마다 확인)
//         node monitor.js --once (한 번만 확인하고 종료. 작업 스케줄러용)

const fs = require("fs");
const path = require("path");

// ---- .env 읽기 (dotenv 없이) ----
function loadEnvFile() {
  const file = path.join(__dirname, ".env");
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    const val = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) process.env[key] = val;
  }
}
loadEnvFile();

const BASE_URL = process.env.LOSTARK_BASE_URL || "https://developer-lostark.game.onstove.com";
const API_KEY = process.env.LOSTARK_API_KEY;
const WEBHOOK = process.env.DISCORD_WEBHOOK_URL || "";
const INTERVAL_MIN = Number(process.env.INTERVAL_MIN || 5);
const KEYWORDS = (process.env.KEYWORDS || "사전,정기 점검 완료 안내")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const STATE_FILE = path.join(__dirname, "seen.json");
const ONCE = process.argv.includes("--once");

if (!API_KEY) {
  console.error("LOSTARK_API_KEY가 없습니다. .env 파일에 넣어주세요.");
  process.exit(1);
}

const log = (...a) => console.log(`[${new Date().toLocaleString("ko-KR")}]`, ...a);

// ---- API ----
async function fetchNotices(keyword) {
  const url = `${BASE_URL}/news/notices?searchText=${encodeURIComponent(keyword)}`;
  // 일시 오류: 기다리면 풀리는 것. 실행 실패로 치지 않음
  const temporary = (why) =>
    Object.assign(new Error(`API 일시 불가(${why}), 다음 주기에 재시도`), { temporary: true });
  const onNetworkError = (e) => {
    throw temporary(e.name);
  };
  const res = await fetch(url, {
    headers: { accept: "application/json", authorization: `bearer ${API_KEY}` },
    signal: AbortSignal.timeout(30_000),
  }).catch(onNetworkError);
  if (res.status === 401 || res.status === 403) {
    throw new Error(`인증 실패(${res.status}). API 키를 확인하세요.`);
  }
  if ([429, 500, 502, 503, 504].includes(res.status)) {
    throw temporary(res.status);
  }
  if (!res.ok) {
    throw new Error(`API 오류 ${res.status}`);
  }
  const data = JSON.parse(await res.text().catch(onNetworkError));
  return Array.isArray(data) ? data : [];
}

// ---- 상태 저장 (이미 알린 공지) ----
function loadSeen() {
  if (!fs.existsSync(STATE_FILE)) return null; // null = 첫 실행
  try {
    return new Set(JSON.parse(fs.readFileSync(STATE_FILE, "utf8")));
  } catch {
    return null;
  }
}
function saveSeen(set) {
  fs.writeFileSync(STATE_FILE, JSON.stringify([...set], null, 2));
}
const idOf = (n) => n.Link || `${n.Title}|${n.Date}`;

// ---- 알림 ----
function formatMessage(n) {
  return `[로스트아크 ${n.Type || "공지"}] ${n.Title}\n${n.Date || ""}\n${n.Link || ""}`;
}
async function notify(n) {
  const msg = formatMessage(n);
  console.log("\n새 공지 발견\n" + msg + "\n");
  if (WEBHOOK) {
    const res = await fetch(WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: msg, allowed_mentions: { parse: [] } }),
    });
    if (!res.ok) throw new Error(`디스코드 웹훅 오류 ${res.status}`);
  }
}

// ---- 한 번 확인 ----
async function check() {
  const found = new Map();
  for (const kw of KEYWORDS) {
    const list = await fetchNotices(kw);
    for (const n of list) {
      if (!n.Title) continue;
      // 서버 검색 결과를 믿지 않고 제목에 키워드가 실제로 있는지 다시 확인
      if (!KEYWORDS.some((k) => n.Title.includes(k))) continue;
      found.set(idOf(n), n);
    }
  }

  let seen = loadSeen();
  if (seen === null) {
    // 첫 실행: 지금 있는 공지는 기록만 하고 알리지 않음 (과거 공지 폭탄 방지)
    seen = new Set(found.keys());
    saveSeen(seen);
    log(`첫 실행: 기존 해당 공지 ${found.size}건을 기록만 했습니다. 이후 새로 올라오는 것만 알립니다.`);
    return;
  }

  let count = 0;
  for (const [id, n] of found) {
    if (seen.has(id)) continue;
    await notify(n); // 실패하면 seen에 안 넣어서 다음 주기에 재시도
    seen.add(id);
    saveSeen(seen);
    count++;
  }
  log(count ? `새 공지 ${count}건 알림 완료` : "새 공지 없음");
}

async function safeCheck() {
  try {
    await check();
  } catch (e) {
    log("오류:", e.message);
    if (e.message.startsWith("인증 실패")) process.exit(1);
    // 1회 실행(Actions)은 일시 오류가 아니면 실패 처리. 계속 실행 모드는 다음 주기 재시도
    if (ONCE && !e.temporary) process.exitCode = 1;
  }
}

// ---- 실행 ----
(async () => {
  log(`시작: 키워드 [${KEYWORDS.join(" | ")}], ${ONCE ? "1회 실행" : `${INTERVAL_MIN}분 간격`}${WEBHOOK ? ", 디스코드 알림 켜짐" : ""}`);
  await safeCheck();
  if (ONCE) return;
  const loop = async () => {
    await safeCheck();
    setTimeout(loop, INTERVAL_MIN * 60 * 1000);
  };
  setTimeout(loop, INTERVAL_MIN * 60 * 1000);
})();
