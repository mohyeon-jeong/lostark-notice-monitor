# 로스트아크 공지 키워드 모니터 (GitHub Actions)

5분마다 공지사항을 확인해서, 제목에 키워드가 들어간 새 공지가 올라오면 디스코드 웹훅으로 링크를 보냅니다.

WARDOGS(스팀 공식 공지)도 함께 확인해서, 한국어로 번역(DeepL)해 전용 채널로 보냅니다. 긴 패치노트는 앞부분만 번역하고 원문 링크를 붙입니다.

## 설정 순서

1. **GitHub에서 새 저장소 만들기 (Public 권장)**
   - Public 저장소는 Actions 사용이 무료입니다.
   - Private 저장소는 무료 사용량(월 약 2,000분)이 5분 간격 실행에는 부족합니다.
   - API 키와 웹훅 주소는 코드에 없고 아래 Secrets에만 들어가니 Public이어도 노출되지 않습니다.

2. **파일 올리기 (Git Bash)**
   ```bash
   cd lostark-notice-monitor
   git init
   git add .
   git status        # .env, seen.json 이 목록에 없는지 꼭 확인!
   git commit -m "init"
   git branch -M main
   git remote add origin https://github.com/내아이디/저장소이름.git
   git push -u origin main
   ```

3. **Secrets 등록**
   저장소 → Settings → Secrets and variables → Actions → New repository secret
   - `LOSTARK_API_KEY` : 로스트아크 API 키 (bearer 는 붙이지 않음)
   - `DISCORD_WEBHOOK_URL` : 디스코드 웹훅 주소
   - `DEEPL_API_KEY` : DeepL API 키 (WARDOGS 번역용)
   - `DISCORD_WEBHOOK_URL_WARDOGS` : WARDOGS 채널 웹훅 주소

4. **첫 실행**
   저장소 → Actions 탭 → "Lostark Notice Monitor" → Run workflow
   - 첫 실행은 기존 공지를 기록만 하고 알리지 않습니다. 로그에 "첫 실행" 문구가 나오면 정상입니다.
   - 이후 5분마다 자동으로 실행됩니다.

## 키워드 바꾸기
`.github/workflows/notice-monitor.yml` 의 `KEYWORDS`(로아), `WARDOGS_KEYWORDS` 값을 수정하세요. (쉼표로 구분)

## 알아둘 점
- GitHub 스케줄 실행은 부하가 크면 몇 분~수십 분 늦어질 수 있습니다.
- 공개 저장소는 60일 동안 저장소 활동이 없으면 예약 실행이 자동으로 꺼집니다. 꺼지면 Actions 탭에서 다시 켜세요.
- 이미 알린 공지 기록(seen.json)은 Actions 캐시에 저장됩니다. 캐시가 사라지면 다음 실행이 첫 실행처럼 기록만 하므로, 그 사이에 올라온 공지는 놓칠 수 있습니다.
- 로컬에서 테스트하려면 `.env.example` 을 `.env` 로 복사하고 `node monitor.js --once` 를 실행하세요.
