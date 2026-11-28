# 표현 카드 (wordiary)

친구에게 쓴 영어 문장을 고쳐 주고, 고친 표현을 카드 한 장으로 만들어 카드뉴스로 묶는 claude.ai 아티팩트입니다.
빌드 과정이 없고, `window.claude`의 `sample`(Claude 호출), `db`(저장), `downloads`(PNG 저장)를 씁니다.

## 흐름

1. **입력**: 영어 문장, 또는 영어로 하고 싶은 한국어. 입력은 "대화"에 속하고, 같은 대화의 앞 문장 최대 6개가 문맥으로 함께 갑니다.
2. **교정**: 하려던 말을 빼지 않은 가장 가까운 교정 → 더 자연스러운 버전 → 한국어 뜻 → 담긴 내용 → (끊긴 문장이면) 어떻게 이해했는지 → 표현 포인트 → 다른 표현 → 덤 → 추천과 이유.
3. **그림**: 자동으로 그리지 않습니다. "무엇을 그릴까요?"에 힌트(예: 커피잔)를 적고 그리기를 누르면 Claude가 그 대상을 4가지로 그립니다. 비워 두면 문장에 나오는 것을 골라 그립니다. 하나를 고르면 카드에 들어가고, 같은 힌트로 다시 그리면 이미 본 컨셉을 피합니다.
4. **직접 추가**: 표현 포인트, 다른 표현, 덤(유익한 표현) 목록마다 "+ 직접 추가"로 표현과 뜻을 넣을 수 있습니다. 넣은 항목은 체크된 채로 들어가고 "내가 추가" 표시와 삭제 버튼이 붙으며, 다듬기로 새 버전이 생겨도 따라갑니다.
4. **다듬기**: 빠른 요청 버튼이나 직접 입력. 모든 버전이 남고 다시 고를 수 있습니다. 이해한 뜻이 틀렸으면 "아니야, 이런 뜻이야"로 바로잡습니다.
5. **카드**: 체크한 항목만 카드 한 장에 들어갑니다. 넘치면 미리보기가 알려 주고, 원하는 항목에서 두 장으로 나눌 수 있습니다. "직접 고치기"로 문장과 항목을 손으로 고칠 수 있고, "이 버전 저장"으로 고친 카드를 최대 10개까지 남겨 다시 불러올 수 있습니다.
6. **카드뉴스**: 내 카드에서 최대 7개 표현을 골라 표지 + 카드 PNG 세트로 묶습니다.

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

## 데이터 (`db`)

- `threads/{id}`: `{ title, createdAt, updatedAt }`
- `entries/{id}` (v2): `{ schema: 2, status: "draft" | "card", threadId, input, versions: [교정 응답 + instruction], vi, which, picks, breakAt, custom, cardVersions: [{ savedAt, card }], drawing: { hint, options: [{ concept, from, art }], pick, signage }, card, usedIn }`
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
