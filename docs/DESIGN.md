# HarmonicTrainer 系统架构与详细技术设计文档

- **文档版本**：v1.1（对应代码 Review 修复后版本）
- **更新日期**：2026-12-30
- **技术栈**：React 18 + TypeScript 5 + Vite 5 + OpenSheetMusicDisplay (OSMD) + JSZip + Web Audio API (`AudioWorklet` + `BiquadFilterNode`) + 原生 CSS

---

## 1. 系统总体架构

应用完全运行在客户端浏览器内，核心由**两条解耦的数据管线**组成：

```text
【管线 A：乐谱编译与指法渲染管线（响应式按需重算）】
  .xml / .mxl (JSZip)
        │
        ▼
  originalXml ──► transposeMusicXML(±12无损 / 非八度按小节五度圈) ──► activeXml
                                                                            │
                                                                            ▼
                                                           parseMusicXML (DOMParser)
                                                     [物理预扫描 → 反复展开 → 和弦/延音清洗]
                                                                            │
                                                                            ▼
                                                        optimizeHarmonicaTabs (Viterbi DP)
                                                      + overrides[writtenBeat] 非破坏性覆写
                                                                            │
                                                ┌───────────────────────────┴───────────────────────────┐
                                                ▼                                                       ▼
                                    injectTabsIntoMusicXML                                      analyzeScoreRange
                                   (按 writtenBeat 精确注入 <lyric>)                             (12/16 孔音域诊断)
                                                │
                                                ▼
                                     SheetMusicView (OSMD SVG)

【管线 B：实时音频采集与练习状态机管线（零漂移低延迟）】
  getUserMedia (AEC=false, NS=false, AGC=false)
        │
        ▼
  BiquadFilterNode 带通滤波 (12孔: 240~2600Hz / 16孔: 120~2600Hz)
        │
        ▼
  AudioWorklet: YinPitchProcessor (1024 窗 / 256 步长 / ~188Hz)
        │
        ├──────────────────────────────┬───────────────────────────────────────┐
        ▼ (~188Hz 全帧)                ▼ (~188Hz 全帧)                          ▼ (30fps / 33ms 节流)
  NoiseCalibrator              WaitModeFSM / PlayAlongEngine             HarmonicaTuner
  (P50/P90 自适应 rmsGate)     (跟音状态机 / 统一音频时钟评分)            (EMA 指针 + 800ms 淡出)
                                       │
                                       ▼
                        OSMD 游标 (writtenBeat) + VirtualHarmonica
```

---

## 2. 目录结构与模块职责

```text
HarmonicTrainer/
├── public/
│   └── pitch-processor.js           # AudioWorklet 独立线程 YIN 基频估计器
├── docs/
│   ├── PRD.md                       # 产品需求文档
│   ├── DESIGN.md                    # 系统架构与详细技术设计文档
│   └── CODE_REVIEW.md               # 设计与代码 Review 报告
└── src/
    ├── types/music.ts               # 全局共享领域模型类型
    ├── core/
    │   ├── harmonica-map.ts         # 12/16 孔 C 调 Solo 映射表与音高/频率换算
    │   ├── mxl-loader.ts            # .xml / .musicxml / .mxl 解压加载
    │   ├── measure-expander.ts      # 物理小节预扫描 + 反复/跳房子展开器
    │   ├── musicxml-parser.ts       # 原生 DOMParser 解析清洗与双拍位生成
    │   ├── tab-optimizer.ts         # 带呼吸平衡惩罚的 Viterbi DP 优化器
    │   ├── tab-lyric-injector.ts    # 基于 writtenBeat 精确查表的 <lyric> 注入器
    │   ├── score-transposer.ts      # 音域诊断与无损八度/半音移调器
    │   ├── noise-calibrator.ts      # P50/P90 分位数环境底噪自适应校准器
    │   ├── wait-mode-fsm.ts         # 跟音有限状态机（含同音连奏解锁与 AB 循环）
    │   ├── play-along-engine.ts     # 跟节奏调度、防尾音连跳与 70/30 评分引擎
    │   ├── audio-engine.ts          # 麦克风图构建、防重复注册 Worklet 与参考音合成器
    │   └── sample-scores.ts         # 内置 3 首 MusicXML 示例乐谱
    ├── components/
    │   ├── SheetMusicView.tsx       # OSMD 包装器（StrictMode 防护、游标同步、拾取）
    │   ├── VirtualHarmonica.tsx     # 12/16 孔动态虚拟口琴条
    │   ├── HarmonicaTuner.tsx       # 暗色实时调音表（440/442/443Hz）
    │   ├── TabOverridePopover.tsx   # 同音异位候选指法弹窗
    │   ├── VisualMetronome.tsx      # 纯视觉节拍器与预备拍倒计时浮层
    │   ├── PlayAlongReportModal.tsx # 跟节奏评分复盘与薄弱小节一键循环弹窗
    │   └── ABLoopBar.tsx            # 小节级 AB 循环控制栏
    └── pages/
        └── PracticePage.tsx         # 主练习工作台与状态编排
```

---

## 3. 核心数据结构与双拍位坐标设计

### 3.1 `ParsedNote` 双拍位坐标
为了同时满足**反复展开后的线性播放**与**谱面物理位置的精准同步**，每个解析后的音符同时携带两个拍位坐标：

- `startBeat`：**展开后演奏拍位**（四分音符为单位，跨反复单调递增）。用于 Viterbi 休止符间隔计算与 `PlayAlongEngine` 时间轴排程。
- `writtenBeat`：**谱面物理拍位**（四分音符为单位，反复跳回时会回退）。专门用于：
  1. 驱动 OSMD 游标对齐（对比 `cursor.iterator.currentTimeStamp.RealValue * 4`，当 `targetWrittenBeat < prevWrittenBeat` 时自动调用 `cursor.reset()`）。
  2. 作为 `overrides: Record<string, TabOption>`（key = `writtenBeat.toFixed(4)`）的索引，实现“反复小节改一次，全曲同步生效”。
  3. 作为 `injectTabsIntoMusicXML` 精确写回 `<lyric>` 的查找键，避免弱起小节、休止符或和弦引起的顺序偏移。

---

## 4. 核心算法与模块详细设计

### 4.1 12/16 孔 Solo C 调映射（`harmonica-map.ts`）
每 4 孔为一个完整八度周期（基准音 `baseMidi`：12 孔从 C4=60 起共 3 个八度；16 孔从 C3=48 起共 4 个八度，前 4 孔标记 `isLowOctave = true`）：

| 孔位偏移 | 吹（Blow） | 吹+推键（Blow+Slide） | 吸（Draw） | 吸+推键（Draw+Slide） |
| :--- | :--- | :--- | :--- | :--- |
| `+0` (1, 5, 9, 13) | C (+0) | C# (+1) | D (+2) | D# (+3) |
| `+1` (2, 6, 10, 14) | E (+4) | **F (+5)** | **F (+5)** | F# (+6) |
| `+2` (3, 7, 11, 15) | G (+7) | G# (+8) | A (+9) | A# (+10) |
| `+3` (4, 8, 12, 16) | **C' (+12)** | **C#' (+13)** | B (+11) | **C' (+12)** |

每个 MIDI 音高的候选列表按“非推键优先、孔位从小到大”排序，自然暴露 `F`、`C`、`C#` 的同音异位选项供优化器与手动弹窗使用。

### 4.2 反复与跳房子展开（`measure-expander.ts`）
1. **第一遍物理预扫描（`prescanPhysicalMeasures`）**：顺序遍历物理 `<measure>`，固化每小节的 `writtenStartBeat`、`durationBeats`、`divisions`（向下继承）以及独立的 `endingStartNumbers: number[]` 与 `hasEndingStop: boolean`（支持单小节内同时包含左侧 `ending start` 与右侧 `ending stop`）。
2. **第二遍展开（`expandMeasuresWithWrittenBeats`）**：维护 `repeatStartIdx`、`currentPass`、`backwardCounts` 与 `activeEndingNumbers`，按 `currentPass` 过滤不匹配的房子小节，并以 `max(12, measures.length * 6)` 防止恶意或残缺乐谱死循环。

### 4.3 呼吸平衡 Viterbi 指法优化（`tab-optimizer.ts`）
- **状态空间**：`dp[step][optIdx][streakBucket]`，其中 `streakBucket ∈ [1..24]` 以 `0.5 拍` 为粒度量化当前同向气息（连续吹或连续吸）累计拍数（上限 12 拍）。
- **转移代价**：
  $$\text{Cost} = c_{\text{slideBase}} + w_{\text{hole}} \cdot |h_t - h_{t-1}| + w_{\text{slideToggle}} \cdot \mathbb{I}(s_t \neq s_{t-1}) + c_{\text{breathSwitch}} + P_{\text{breath}}(\text{streak})$$
  - 其中 $P_{\text{breath}}(\text{streak}) = w_{\text{breath}} \cdot \max(0, \text{streak} - 4.0)^2$（默认 $w_{\text{breath}} = 1.65$）。
  - 若相邻音符间休止间隙 `restGap >= 1.0` 拍，自动重置 `streak`。
- **复杂度**：每音最多 3 个候选孔位 × 24 个呼吸桶，单音转移计算量极小，千音级乐谱耗时 < 5ms。

### 4.4 AudioWorklet YIN 基频估计与底噪校准（`pitch-processor.js` & `noise-calibrator.ts`）
- **浏览器音频采集防坑**：`getUserMedia` 显式设置 `echoCancellation: false`、`noiseSuppression: false`、`autoGainControl: false`，防止浏览器 WebRTC 降噪模块把口琴持续纯音识别为啸叫并衰减。
- **滑动窗口与防重注**：
  - `YinPitchProcessor` 严格区分冷启动填满（`bufferWritePos < 1024`）与稳态滑动窗口（`copyWithin` + `set`），每次推进 `hopSize = 256` 样本（48kHz 下约 5.33ms/帧）。
  - 静音短路：`rms < 0.003` 直接输出空帧节省 CPU。
  - CMND 搜索范围 `[tauMin, tauMax]` 对应 `120Hz ~ 2600Hz`，`yinThreshold = 0.2`，辅以抛物线插值精化周期，`clarity = 1 - cmnd[bestTau]`。
  - `HarmonicaAudioEngine` 记录 `workletLoadedCtx`，避免停启麦克风时在同一 `AudioContext` 重复调用 `addModule`。
- **底噪校准器**：忽略麦克风冷启动前 `150ms` 爆音，采集 `1000ms` 原始 RMS，按 `clamp(max(P50 * 2.4, P90 * 1.45), 0.008, 0.075)` 输出自适应 `rmsGate`。

### 4.5 跟音状态机（`wait-mode-fsm.ts`）
- **三态流转**：
  - `IDLE` → 满足 `rms >= rmsGate && clarity >= clarityThreshold && |centsError| <= centsTolerance`（经 3 帧中值滤波）→ `TRACKING`。
  - `TRACKING` → 持续保持 `holdDurationMs`（默认 60ms）→ 推进下一音；若下一音 `midi` 与当前音相同且仍在发声，转入 `WAIT_REATTACK`，否则回 `IDLE`。
  - `WAIT_REATTACK` → 两条解锁路径：
    1. **换气停顿**：`rms < rmsGate` 或 `rms < peakRms * 0.45`；
    2. **舌头吐音（Onset）**：能量先跌落至峰值 `65%` 以下记录谷底 `troughRms`，随后再抬升超过 `troughRms * 1.5`。
- **状态热更新**：底噪校准或容差调整通过 `updateRmsGate` / `updateConfig` 实时生效，不重建状态机、不丢失当前进度。

### 4.6 跟节奏引擎与防连跳机制（`play-along-engine.ts`）
- **零漂移时钟**：所有节拍脉冲、预备拍倒计时与音符捕获窗口统一读取 `audioCtx.currentTime * 1000`，彻底消除 `setInterval` / `Date.now()` 漂移。
- **早到捕获与防尾音连跳**：
  - 捕获窗口为 `[expectedStartMs - min(140ms, halfBeatMs), expectedEndMs]`。
  - 若当前目标音与刚命中的上一音同音高且中间未出现有效静音间隔，禁止在 `expectedStartMs - 30ms` 之前被上一音尾音提前触发。
- **评分权重**：总分 = `Math.round(pitchScore * 0.7 + rhythmScore * 0.3)`，输出 `weakMeasures` 供一键启动 AB 循环。

---

## 5. 前端工程与状态同步规范

1. **OSMD 渲染防抖与滚动保持**：
   - 使用递增 `renderTokenRef` 拦截 React 18 StrictMode 双挂载引发的过期异步 `.load()` 回调。
   - 重绘前保存 `scrollContainerRef.current.scrollTop`，`osmd.render()` 完成后立即恢复。
2. **两级状态重建边界**：
   - 修改单个音符的 `overrides` **仅**触发 `optimizeHarmonicaTabs` → `injectTabsIntoMusicXML` → `SheetMusicView` 重绘，**绝不**重建 `WaitModeFSM`。
   - 切换曲目、声部、12/16 孔规格或执行移调，清空 `overrides` 并重建 `WaitModeFSM`。
3. **主线程帧率隔离**：`HarmonicaAudioEngine` 将 ~188Hz 原始帧直通至 DSP 状态机；`HarmonicaTuner` 通过 33ms 节流（~30fps）刷新 React 状态，降低主线程重排开销。

---

## 6. 后续架构演进预留

- **MIDI 文件导入**：新增 `src/core/midi-loader.ts`，将标准 SMF（`.mid`）解析为与 `ParsedScore` 同构的数据或转换为轻量 MusicXML 复用现有管线。
- **PWA 离线打包**：接入 `vite-plugin-pwa` 缓存静态资源与 `/pitch-processor.js`，实现弱网/无网秒开。
- **原生端迁移（Flutter + C++ FFI）**：`src/core/` 下全部核心模块均为纯 TypeScript 逻辑（无 React 依赖），状态机与 Viterbi 算法可直接按 1:1 逻辑移植至 Dart/C++，音频层平滑替换为 Android `Oboe` / iOS `AVAudioEngine`。
