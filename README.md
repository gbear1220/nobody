# NOBODY (가제)

해골 몬스터가 주인공이 되어 인간 모험가 원정대와 맞서는 **언바운드 자동공격 핵앤슬래쉬 3D ARPG**입니다.  
모바일(앱 포팅 대비)과 PC(스팀 포팅 대비) 모두에 대응하는 단일 반응형 코드베이스(Three.js + TypeScript + Vite)로 제작되었습니다.

## 주요 특징
- **3종 해골 영웅**: 해골 검사(근접 회전 참격·방패 돌진), 해골 마법사(유도 영혼탄·연쇄 번개·서리 폭발), 해골 궁수(관통 멀티샷·화살 폭풍)
- **디아블로2 스타일 3대 모듈형 지역 (`3×3` 청크)**
  1. `1구역 · 지하묘역과 공동묘지` (`?zone=crypt`)
  2. `2구역 · 인간 변경 마을과 병영` (`?zone=outpost`)
  3. `3구역 · 왕국 성채와 마법사의 탑` (`?zone=citadel`)
- **자동공격 전투 & 디아블로식 루팅**: 파괴 가능 오브젝트, 성소(Shrine), 등급별 빛기둥(일반/마법/희귀/고유) 및 실시간 3D 무기 교체
- **초미니멀 반응형 UI**: PC 키캡 자동 표시 / 모바일 터치 조이스틱 + 엄지 동선 대시·궁극기 버튼

## 실행 방법
```bash
npm install
npm run dev
```

## 테스트 & 빌드
```bash
npm run typecheck
npm test
npm run build
```

## CC0 에셋 출처
- **KayKit** (Characters, Skeletons, Adventurers, Dungeon Remastered, Halloween Bits, Forest Nature, RPG Tools) — CC0
- **Kenney** (Fantasy Town Kit, Particle Pack) — CC0
