# AGENTS.md — 随机骰子 3D（random-dice）

## 定位

Fzcpp/random-dice 是《Random Dice: PvP Defense》的非官方、非商业低多边形复刻，挂在 lowpoly-game 总站的 games/random-dice。

首版只做单机 AI 镜像 PvP：5×3 骰子盘、5 枚骰子卡组、三颗心、每波 Boss。

## 硬约束

- 运行时 UI 与文案保持全中文。视觉是深色低多边形魔法棋盘，不使用前端框架和外部字体。
- 不使用原作的图片、模型、音频、UI 贴图、字体、反编译资源或 Wiki 图片；所有模型、图标、音效由本仓库原创生成。
- 纯静态、相对路径、可 iframe 嵌入；退出时用 postMessage({ type: 'lowpoly:exit' }) 通知总站，不操作 window.top。
- 构建产物必须落在本仓库的 site/；dist/、site/、node_modules/ 不进仓库。
- 设计文档 DESIGN.md 是玩法与数值的基准；改规则先改文档，再改代码。数值偏离 Wiki 原值时，必须在附录 A.5 记录原值、本作取值与理由。

## 机制事实（复刻基准）

- 盘面 5 列 × 3 行，共 15 格；卡组固定 5 枚骰子，类型不可重复。
- 开局 100 SP；召唤费用 10 + 10 × 已召唤次数，无上限；填满 15 格共需 1200 SP。
- 两枚同类型同点数骰子合成，结果点数 +1、类型从卡组随机；最高 7 点。
- 局内强化按骰子类型共享：100 / 200 / 400 / 700 SP，等级 1–5，共 1400 SP。
- 初始 3 颗心；普通/快速怪漏过扣 1 心，大型/Boss 漏过扣 2 心。
- 每波：小怪阶段 90 秒起，每波 −10 秒，最低 40 秒；结束后 2 秒 Boss 入场。
- Boss 生命值 = 16000 × 波次 + 0.5 × 场上剩余小怪总生命值（原作 25000，本作校准）。
- 小怪生命 = 100 × 1.34^(波次−1)；刷怪间隔首波 0.9 秒、每波 −0.05 秒、最低 0.45 秒。
- 玩家击杀非 Boss 敌人会向对手送出同种、同血量的敌人，只传送一次。
- 击杀 SP = 10 + 10 × 已击败 Boss 数，上限 100，狂暴后 110；击杀 Boss 为 10 倍。
- 第 7 波起死亡波（小怪移速 +25%、生命 +50%、Boss 冷却 −20%）；第 10 波起狂暴（Boss 生命 +20%、冷却 −25%、每波混入大型怪）；第 20 波后终局每 30 秒双方各失 1 心。
- 三档难度只改对手卡组、决策间隔、决策质量与策略旋钮，不改数值；见 DESIGN.md 8.1–8.3。

## 代码结构

- src/core/：types.ts、rng.ts、balance.ts、diceData.ts、enemyData.ts、classData.ts；所有数值只在这里改（balance.ts 的 TUNING 是需要校准的量）。
- src/game/：Battle.ts 对局状态机、combat.ts 出手与周期技能、bosses.ts Boss 技能、ai.ts AI 决策、path.ts 环形路径、sim.ts 无界面模拟入口；不碰 DOM 与 three.js。
- src/render/：stage.ts、layout.ts、assets.ts、arenaView.ts、diceView.ts、enemyView.ts、effects.ts、battleView.ts。
- src/ui/：dom.ts、glyphs.ts、statText.ts、hud.ts、screens.ts。
- src/app.ts：应用装配与固定步长主循环；src/main.ts：启动入口；src/save.ts：存档；src/audio.ts：WebAudio。
- tools/stage-site.mjs：复制 game.html、styles、dist、模型、封面到 site/。
- tools/simulate.mjs：批量模拟对局，校准胜率、时长与波次分布（多线程；支持 --sweep / --matrix / --stat / --boss / --growth 与 AI 旋钮覆盖）。
- tools/serve.mjs：零依赖本地静态服务器，node tools/serve.mjs [端口] [目录]，默认提供 site/（默认端口 8766，被占用时换 8791 / 8792）。
- tools/iframe-test.html：iframe 窄屏与 postMessage 冒烟页；先 node tools/serve.mjs 8792 .，再打开 /tools/iframe-test.html?w=800&h=600。

## 资产生成

- 所有 3D 模型在 assets/models/src/*.forma；用全局 forma 命令导出 GLB 到 assets/models/generated/。
- 骰子使用统一圆角骰胚 dice.forma，点数用运行时实例化圆点；类型徽记是自绘矢量（src/ui/glyphs.ts）。
- assets/models/previews/*.png 是导出预览图，用于检查模型。
- assets/scripts/*.py：生成 .forma 源文件、批量导出、检查 GLB。
- 音效全部用 WebAudio 合成，不引入外部音频文件。

## 验证方式

没有自动化玩法测试，必须做浏览器 smoke test：

1. npm run check（typecheck + build + stage）通过，site/ 无源码与 node_modules。
2. 打开 game.html，主菜单、难度、卡组、图鉴、设置、玩法说明、对局、结算无控制台报错。
3. 召唤费用按 10、20、30…递增；满盘不能召唤。
4. 同类型同点数可合成，点数 +1，类型随机；7 点不可再合。
5. 局内强化费用 100/200/400/700，升满 1400 SP。
6. 普通怪漏过扣 1 心，Boss 漏过扣 2 心，三心归零判负。
7. 每波结束刷 Boss；Boss 技能预警与效果正常。
8. AI 会召唤、合成、强化；三档难度有差异。
9. 结算奖励写入 localStorage，刷新后保留。
10. iframe 内退出按钮能回到总站列表（用 tools/iframe-test.html 验证 lowpoly:ready 与 lowpoly:exit）。
11. 800×600 窄屏不溢出，触屏可完成核心操作。
12. 改数值后跑 tools/simulate.mjs --sweep 与 --matrix，确认胜率与时长仍在 DESIGN.md 8.3 的目标区间。
