# 표현 카드 (wordiary)

친구에게 쓴 영어 문장을 고쳐 주고, 고친 표현을 카드 한 장으로 만들어 카드뉴스로 묶는 claude.ai 아티팩트입니다.
빌드 과정이 없고, `window.claude`의 `sample`(Claude 호출), `db`(저장), `downloads`(PNG 저장)를 씁니다.

## 흐름

왼쪽 메뉴(휴대폰에서는 위쪽 가로 메뉴)로 네 화면을 오갑니다. 주소 끝 `#correct`, `#records`, `#images`, `#cards`로 바로 열 수 있습니다.

1. **교정**: 물어보기 → 결과(가장 가까운 교정, 더 자연스러운 버전, 한국어 뜻, 담긴 내용, 표현 포인트, 다른 표현, 덤, 추천) → AI로 다듬기 → 원하면 "기록에 저장". 같은 대화의 앞 문장 최대 6개가 문맥으로 함께 갑니다. 목록마다 "+ 직접 추가"로 표현을 더할 수 있습니다. 저장하지 않은 교정은 "최근 교정"에 남습니다.
2. **기록**: "교정에서 저장"과 "따로 기록" 두 가지입니다. 따로 기록은 직접 쓰기(영어 문장, 한국어 뜻), 또는 다른 AI와 나눈 교정 대화를 붙여 넣어 Claude가 새로 교정하지 않고 정리하는 방식입니다.
3. **이미지**: 힌트(예: 커피잔)와, 원하면 맞출 기록을 골라 그리기를 누르면 4가지로 그립니다. 그린 이미지는 기록과 따로 저장되고 어느 카드에나 쓸 수 있습니다. 같은 힌트로 다시 그리면 이미 그린 컨셉을 피합니다.
4. **카드**: 기록 고르기 → 이미지 고르기 → 문장과 넣을 항목 체크 → 미리보기(직접 고치기, 버전 저장, 두 장으로 나누기) → 카드 저장. 내 카드에서 최대 7장을 골라 카드 묶음을 만들고, 이미 묶음에 들어간 카드에는 그 묶음으로 가는 링크가 붙습니다.

## 파일

| 파일 | 역할 |
|---|---|
| `index.html`, `styles.css` | 화면 |
| `js/app.js` | 상태, 화면 그리기, `db` 읽기/쓰기, Claude 호출 순서 |
| `js/correct.js` | 교정·다듬기 프롬프트와 응답 검증 |
| `js/examples.js` | 프롬프트 예시로 쓰는 실제 교정 대화 4개 |
| `js/ai.js` | 그림 프롬프트와 응답 검증 |
| `js/draw.js` | 그림 검증(`cleanShape`), 손그림 흔들림과 붓 선 렌더러 |
| `js/glyphs.js` | 그림 프롬프트 예시: 문장 → 그릴 말 → 그림 |
| `js/icons.js` | 기본 아이콘(그림이 실패했을 때, 섹션 표시) |
| `js/cardmodel.js` | 카드 데이터: 예전 카드 변환, 체크 → 카드, 두 장 나누기 |
| `js/card.js`, `js/text.js` | 1080×1350 캔버스 렌더러와 줄바꿈 |
| `js/sample.js` | 저장이나 Claude를 쓸 수 없을 때 보여 주는 예시 |
| `js/i18n.js` | 화면 언어(한국어/English) 사전. 고른 언어는 브라우저에 기억 |

## 데이터 (`db`)

- `threads/{id}`: `{ title, createdAt, updatedAt }`
- `images/{id}`: `{ createdAt, batchId, hint, recordId, concept, from, art }` (그리기 한 번에 4개, 같은 batchId)
- `entries/{id}` (v2): `{ schema: 2, source: "correct" | "manual" | "import", recorded, status: "draft" | "card", image: { id, art, concept }, threadId, input, versions: [교정 응답 + instruction], vi, which, picks, breakAt, custom, cardVersions: [{ savedAt, card }], card, usedIn }`. 예전 버전에서 교정 화면에 그린 그림은 `drawing`에 남아 있고, 이미지 목록과 카드 만들기에서 함께 보입니다.
- `entries/{id}` (예전): `{ input, reply, card: { ko, en, icon, alt, tip, sign? }, usedIn }`. 저장된 데이터는 그대로 두고 `normalizeCard`가 읽을 때 v2로 바꿉니다.
- `batches/{id}`: `{ createdAt, pages: [card], entryIds }`

## 그림 규칙

Claude는 200×200 상자 안의 도형만 돌려줍니다: 절대 좌표 `M L Q C Z` path, 원 `{c}`, 타원 `{e}`. 칠 방식은 `s`(붓 선), `d`(꽉 찬 잉크)이고, 한 가지 잉크 색으로만 그립니다. 스타일 예시는 `js/glyphs.js`에 있습니다.
`cleanShape`가 명령어, 좌표 범위, 개수를 검사하고, 통과한 도형만 기본 아이콘과 같은 흔들림 렌더러로 그립니다. 하나도 통과하지 못하면 한 번 다시 요청하고, 그래도 안 되면 기본 아이콘을 씁니다.

## 개발

```sh
pnpm test        # node --test: 그림 검증, 교정 응답 검증, 카드 모델
pnpm serve       # http://localhost:4173 (Claude와 저장 없이 예시 화면이 뜹니다)
```

아티팩트로 올릴 때는 `index.html`을 페이지로, `styles.css`, `js/*.js`, `fonts/*.woff2`를 `files`로 함께 publish하고 `sample`, `db`, `downloads` 기능을 선언합니다.
