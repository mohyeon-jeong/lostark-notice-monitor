// 게임 공지 키워드 모니터 (로스트아크, WARDOGS)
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
const INTERVAL_MIN = Number(process.env.INTERVAL_MIN || 5);
const ONCE = process.argv.includes("--once");
const splitKeywords = (s) => s.split(",").map((k) => k.trim()).filter(Boolean);

const log = (...a) => console.log(`[${new Date().toLocaleString("ko-KR")}]`, ...a);

// ---- HTTP ----
async function requestJson(url, options = {}, label = "") {
  // 일시 오류: 기다리면 풀리는 것. 실행 실패로 치지 않음
  const temporary = (why) =>
    Object.assign(new Error(`${label}API 일시 불가(${why}), 다음 주기에 재시도`), { temporary: true });
  const onNetworkError = (e) => {
    throw temporary(e.name);
  };
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(30_000) }).catch(onNetworkError);
  if (res.status === 401 || res.status === 403) {
    throw new Error(`${label}인증 실패(${res.status}). API 키를 확인하세요.`);
  }
  if ([429, 500, 502, 503, 504].includes(res.status)) {
    throw temporary(res.status);
  }
  if (!res.ok) {
    throw new Error(`${label}API 오류 ${res.status}`);
  }
  return JSON.parse(await res.text().catch(onNetworkError));
}

// ---- 소스별 조회: { id, title, link, date, body } 형태로 반환 ----
async function fetchLostark(keywords) {
  const found = new Map();
  for (const kw of keywords) {
    const data = await requestJson(`${BASE_URL}/news/notices?searchText=${encodeURIComponent(kw)}`, {
      headers: { accept: "application/json", authorization: `bearer ${API_KEY}` },
    });
    for (const n of Array.isArray(data) ? data : []) {
      if (!n.Title) continue;
      // 서버 검색 결과를 믿지 않고 제목에 키워드가 실제로 있는지 다시 확인
      if (!keywords.some((k) => n.Title.includes(k))) continue;
      // 최근 2일 공지만. Date는 시간대 없는 KST라 +09:00을 붙임 (Actions는 UTC)
      if (Date.now() - Date.parse(`${n.Date}+09:00`) > 2 * 24 * 60 * 60 * 1000) continue;
      const id = n.Link || `${n.Title}|${n.Date}`;
      found.set(id, { id, title: n.Title, link: n.Link, date: n.Date, body: "", type: n.Type });
    }
  }
  return [...found.values()];
}

async function fetchWardogs(keywords) {
  // feeds 지정: 안 하면 외부 매체 기사까지 섞여 나옴
  const data = await requestJson(
    "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=1867240&count=10&maxlength=0&feeds=steam_community_announcements&format=json",
    {},
    "Steam "
  );
  return data.appnews.newsitems
    .filter((n) => keywords.some((k) => n.title.toLowerCase().includes(k.toLowerCase())))
    .reverse() // 오래된 것부터 알림
    .map((n) => ({
      id: n.gid,
      title: n.title,
      link: `https://store.steampowered.com/news/app/1867240/view/${n.gid}`,
      date: new Date(n.date * 1000).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }),
      body: n.contents,
    }));
}

const SOURCES = [
  {
    name: "로스트아크",
    stateFile: "seen.json",
    keywords: splitKeywords(process.env.KEYWORDS || "사전,정기 점검 완료 안내"),
    translate: false,
    webhook: process.env.DISCORD_WEBHOOK_URL || "",
    fetch: fetchLostark,
  },
  {
    name: "WARDOGS",
    stateFile: "seen-wardogs.json",
    keywords: splitKeywords(process.env.WARDOGS_KEYWORDS || "patch,season,maintenance,update,hotfix"),
    translate: true,
    webhook: process.env.DISCORD_WEBHOOK_URL_WARDOGS || "",
    fetch: fetchWardogs,
  },
];

// ---- 본문 정리 / 번역 ----
function cleanSteamBBCode(text) {
  return text
    .replace(/\[(img|carousel|previewyoutube|dynamiclink)\b[^\]]*\][\s\S]*?\[\/\1\]/gi, "")
    .replace(/\[\*\]/g, "• ")
    .replace(/\[(?:\/(?:p|h[1-3]|list|olist|quote|tr)|h[1-3]|hr)\]/gi, "\n")
    .replace(/\[\/(?:td|th)\]/gi, " ")
    .replace(/(?<!\\)\[\/?(?:\*|b|i|u|p|list|olist|quote|url|hr|table|tr|th|td)(?:[ =][^\]]*)?\]/gi, "")
    .replace(/\\([[\]])/g, "$1")
    .replaceAll("{STEAM_CLAN_IMAGE}", "https://clan.akamai.steamstatic.com/images")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// 번역 전에 잘라서 DeepL 무료 한도를 아낌
function truncateAtLine(text, max = 3500) {
  if (text.length <= max) return { text, cut: false };
  const end = text.lastIndexOf("\n", max);
  return { text: text.slice(0, end > 0 ? end : max).trim(), cut: true };
}

async function translateKo(texts) {
  const key = process.env.DEEPL_API_KEY;
  if (!key) throw new Error("DEEPL_API_KEY가 없습니다.");
  const host = key.endsWith(":fx") ? "api-free.deepl.com" : "api.deepl.com";
  const data = await requestJson(
    `https://${host}/v2/translate`,
    {
      method: "POST",
      headers: { authorization: `DeepL-Auth-Key ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ text: texts, target_lang: "KO" }),
    },
    "DeepL "
  );
  return data.translations.map((t) => t.text);
}

// ---- 상태 저장 (이미 알린 공지) ----
function loadSeen(file) {
  if (!fs.existsSync(file)) return null; // null = 첫 실행
  try {
    return new Set(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}
function saveSeen(file, set) {
  fs.writeFileSync(file, JSON.stringify([...set], null, 2));
}

// ---- 알림 ----
async function buildPayload(source, n) {
  if (!source.translate) {
    return { content: `[${source.name} ${n.type || "공지"}] ${n.title}\n${n.date || ""}\n${n.link || ""}` };
  }
  const { text, cut } = truncateAtLine(cleanSteamBBCode(n.body));
  const [title, body = ""] = await translateKo(text ? [n.title, text] : [n.title]);
  const more = cut ? "\n\n… 전체 내용은 원문 링크에서" : "";
  // 디스코드 제한: embed 제목 256자, 설명 4096자
  return {
    embeds: [
      {
        title: `[${source.name}] ${title}`.slice(0, 256),
        url: n.link,
        description: body.slice(0, 4096 - more.length) + more,
        footer: { text: `${n.title} · ${n.date}` },
      },
    ],
  };
}
async function notify(source, n) {
  const payload = await buildPayload(source, n);
  const embed = payload.embeds?.[0];
  console.log("\n새 공지 발견\n" + (payload.content || `${embed.title}\n${embed.description}\n${embed.url}`) + "\n");
  if (source.webhook) {
    const res = await fetch(source.webhook, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, allowed_mentions: { parse: [] } }),
    });
    if (!res.ok) throw new Error(`디스코드 웹훅 오류 ${res.status}`);
  }
}

// ---- 한 번 확인 ----
async function check(source) {
  const found = await source.fetch(source.keywords);
  const stateFile = path.join(__dirname, source.stateFile);

  let seen = loadSeen(stateFile);
  if (seen === null) {
    // 첫 실행: 지금 있는 공지는 기록만 하고 알리지 않음 (과거 공지 폭탄 방지)
    seen = new Set(found.map((n) => n.id));
    saveSeen(stateFile, seen);
    log(`[${source.name}] 첫 실행: 기존 해당 공지 ${found.length}건을 기록만 했습니다. 이후 새로 올라오는 것만 알립니다.`);
    return;
  }

  let count = 0;
  for (const n of found) {
    if (seen.has(n.id)) continue;
    await notify(source, n); // 실패하면 seen에 안 넣어서 다음 주기에 재시도
    seen.add(n.id);
    saveSeen(stateFile, seen);
    count++;
  }
  log(`[${source.name}] ${count ? `새 공지 ${count}건 알림 완료` : "새 공지 없음"}`);
}

async function safeCheck() {
  // 소스별로 따로 처리: 한쪽 오류가 다른 쪽을 막지 않음
  for (const source of SOURCES) {
    try {
      await check(source);
    } catch (e) {
      log(`[${source.name}] 오류:`, e.message);
      if (e.message.startsWith("인증 실패")) process.exit(1); // 로아 API 키 문제
      // 1회 실행(Actions)은 일시 오류가 아니면 실패 처리. 계속 실행 모드는 다음 주기 재시도
      if (ONCE && !e.temporary) process.exitCode = 1;
    }
  }
}

// ---- 실행 ----
async function main() {
  if (!API_KEY) {
    console.error("LOSTARK_API_KEY가 없습니다. .env 파일에 넣어주세요.");
    process.exit(1);
  }
  for (const s of SOURCES) {
    log(`시작: [${s.name}] 키워드 [${s.keywords.join(" | ")}]${s.webhook ? ", 디스코드 알림 켜짐" : ""}`);
  }
  log(ONCE ? "1회 실행" : `${INTERVAL_MIN}분 간격`);
  await safeCheck();
  if (ONCE) return;
  const loop = async () => {
    await safeCheck();
    setTimeout(loop, INTERVAL_MIN * 60 * 1000);
  };
  setTimeout(loop, INTERVAL_MIN * 60 * 1000);
}

if (require.main === module) main();

module.exports = { cleanSteamBBCode, truncateAtLine };
