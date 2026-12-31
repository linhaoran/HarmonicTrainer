# HarmonicTrainer 设计与代码 Review 报告

- **审查日期**：2026-12-30
- **审查范围**：全量核心引擎（`public/pitch-processor.js`、`src/core/*`）与主要交互组件（`SheetMusicView.tsx`、`PracticePage.tsx` 等）
- **审查维度**：声学 DSP 正确性、乐谱解析边界条件、状态机鲁棒性、React/OSMD 工程质量、文档一致性

---

## 1. 已发现并完成修复的代码缺陷（6 项）

| 编号 | 级别 | 涉及模块 | 问题描述与根因 | 修复方案与状态 |
| :--- | :--- | :--- | :--- | :--- |
| **CR-01** | **P0** | `public/pitch-processor.js` | **冷启动首窗样本重复写入**：当 `bufferWritePos` 刚好填满 `1024` 样本时，同一次 `process()` 又进入 `if (bufferWritePos >= windowSize)` 分支执行 `copyWithin + set`，导致首窗末尾 128 样本被覆盖写入两次。 | 改用互斥 `if / else` 分离冷启动填满与稳态滑动窗口，并在填满瞬间正确处理溢出样本与首帧触发。**（已修复）** |
| **CR-02** | **P0** | `src/core/audio-engine.ts` | **麦克风重启重复注册 AudioWorklet 崩溃**：`start()` 复用 `this.audioCtx`，关闭后再开启麦克风会重复调用 `ctx.audioWorklet.addModule('/pitch-processor.js')`，触发浏览器 `NotSupportedError`（同名 Processor 已注册）。 | 增加 `workletLoadedCtx` 缓存标记，同一 `AudioContext` 仅加载注册一次。**（已修复）** |
| **CR-03** | **P0** | `src/core/measure-expander.ts` | **单小节跳房子起止标记被吞掉**：当同一小节左侧有 `<ending type="start"/>`、右侧有 `<ending type="stop"/>`（如示例曲目《半音推键与反复练习》第 3 小节），单一 `endingType` 字段会保留 `'start'` 而丢弃 `'stop'`，导致 `activeEndingNumbers` 未在离开小节时清空。 | 将单一字段拆分为 `endingStartNumbers: number[]` 与 `hasEndingStop: boolean` 两个独立标记，完整支持单小节及跨小节跳房子。**（已修复）** |
| **CR-04** | **P1** | `src/core/tab-lyric-injector.ts` | **指法注入依赖顺序计数易受弱起/和弦/重号小节影响**：原实现按 `measureNumber` 归组并用 `labelCursor++` 顺序写入，遇到弱起小节（`number="0"`）、复杂和弦或非连续小节号时存在指法错位风险。 | 重构为复用 `prescanPhysicalMeasures`，计算每个主声部首音符的精确 `writtenBeat` 去查 `tabByWrittenBeat` 表，彻底消除顺序偏移。**（已修复）** |
| **CR-05** | **P1** | `src/core/play-along-engine.ts` | **跟节奏早到窗口被上一音同音尾音误触发**：相邻两音同音高时，上一音刚判定完成，5ms 后持续尾音落入下一音 140ms 早到捕获窗口，导致下一音被瞬间误判为抢拍命中。 | 增加 `lastMatchedMidi` 与 `sawSilenceSinceMatch` 状态跟踪，若同音且中间未出现静音间断，禁止在 `expectedStartMs - 30ms` 之前被尾音提前捕获，并在 `start()` 重置。**（已修复）** |
| **CR-06** | **P2** | `src/core/score-transposer.ts` | **多调号曲目移调拼写不一致**：非八度移调时原实现先遍历全曲 `<key><fifths>`，仅用最后一个调号决定全曲 `preferFlats`，导致中途转调乐谱前半段升降号拼写不贴合原调性。 | 改为按 `<measure>` 顺序遍历，遇到 `<attributes><key><fifths>` 时动态更新当前生效的 `preferFlats`。**（已修复）** |

---

## 2. 仍需在下一迭代重点补齐的设计与工程建议（Backlog）

| 编号 | 级别 | 领域 | 建议内容 |
| :--- | :--- | :--- | :--- |
| **BL-01** | **P1** | 自动化测试 | 引入 `Vitest` + `happy-dom`，为 `harmonica-map`、`musicxml-parser`、`tab-optimizer`、`score-transposer`、`wait-mode-fsm`、`play-along-engine`、`midi-loader` 补齐 7 套单元测试（覆盖 CR-03/04/05/06 回归）。**（已完成）** |
| **BL-02** | **P1** | 跟音体验 | 在 `WaitModeFSM` 中补齐**快歌动态 `holdDurationMs`（35~40ms）**与**超音域音符可选自动跳过（`autoSkipOutOfRange`）**。**（已完成）** |
| **BL-03** | **P1** | 乐谱格式 | 补齐纯 TypeScript **标准 MIDI (`.mid`/`.midi`) 解析与 MusicXML 3.1 转换器**（过滤第 10 打击乐通道、支持跨小节延音线拆分与多轨选轨）。**（已完成）** |
| **BL-04** | **P2** | 谱面交互 | 为 `SheetMusicView` 补充缩放控制（Zoom 0.7x~1.4x）与键盘快捷键（空格启停、左右方向键切音、R 键重头开始）。 |
| **BL-05** | **P2** | 离线部署 | 配置 `vite-plugin-pwa` 与 Service Worker，缓存主包与 `/pitch-processor.js`，实现移动端/平板离线桌面图标安装。 |
