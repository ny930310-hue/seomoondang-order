# 시안 이미지 넣는 곳

손님별 진행상태 페이지(`/status/<slug>.html`, `/status/view.html?id=<slug>`)의 **🎨 시안 확인 및 수정 요청** 섹션에 뜨는 시안 이미지입니다.

## 가장 쉬운 방법 — 관리자 페이지에서 올리기

1. `https://ny930310-hue.github.io/seomoondang-order/admin.html` 을 엽니다.
2. 거래처 카드를 눌러 펼치고 **🎨 시안 사진** 에서 버전(1차 시안 / 수정 시안 / 최종 시안)을 고릅니다.
3. **📷 사진 추가** 로 사진을 고르면, 긴 변 900px JPEG로 줄여 `designs/<slug>/v1-1.jpg` 같은 이름으로 GitHub에 바로 커밋되고 `data/orders.json` 에도 기록됩니다.
4. 손님 페이지에 30~60초 안에 나타납니다.

관리자 페이지에서 사진을 빼면 목록(`data/orders.json`)에서만 빠지고 GitHub의 이미지 파일은 남습니다. 파일까지 지우려면 GitHub에서 직접 지웁니다.

## 파일 규칙 (직접 넣을 때)

1. 손님별 폴더를 만들고 이미지를 넣습니다. (폴더 이름 = 주소의 `slug`)

   | 손님 | 폴더 | 주소 |
   | --- | --- | --- |
   | 본빛네이처예술교육원 | `designs/bonbit/` | `status/bonbit.html` |
   | 알파 병영 | `designs/alpha/` | `status/alpha.html` |
   | 일성하이스코 | `designs/ilsung/` | `status/ilsung.html` |
   | 옥외광고협회 | `designs/outdoor/` | `status/outdoor.html` |
   | 일반손님 포스터 | `designs/poster/` | `status/view.html?id=poster` |

2. 파일 이름 앞부분으로 시안 버전이 정해집니다. (뒤 번호는 순서)

   | 파일 이름 예 | 탭 이름 |
   | --- | --- |
   | `v1-1.jpg`, `v1-2.jpg` | 1차 시안 |
   | `v2-1.jpg` | 수정 시안 |
   | `v3-1.jpg` | 수정 시안 2 |
   | `final-1.jpg` | 최종 시안 |

   확장자는 jpg · jpeg · png · webp · gif · avif 를 씁니다. 파일 이름에 버전 접두어가 없으면 "참고 시안"으로 묶입니다.

3. 손님 페이지에 보이려면 `data/orders.json` 의 해당 건 `designs` 목록에도 경로를 넣어야 합니다.
   (관리자 페이지에서 올리면 이 단계가 자동입니다.)

## 참고

- 이 폴더의 이미지는 GitHub Pages로 공개됩니다. 주소를 아는 사람은 누구나 열 수 있으니, 손님에게 보여 줄 시안만 넣습니다.
- 손님 휴대폰에서 빨리 열리도록 긴 변 900~1600px 안쪽으로 줄입니다. (관리자 페이지는 900px로 자동 축소)
