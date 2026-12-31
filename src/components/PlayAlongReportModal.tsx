import React from 'react';
import { PlayAlongReport } from '../types/music';
import './PlayAlongReportModal.css';

interface PlayAlongReportModalProps {
  report: PlayAlongReport | null;
  onClose: () => void;
  onRetry: () => void;
  onPracticeWeakMeasures: (startMeasure: number, endMeasure: number) => void;
}

export const PlayAlongReportModal: React.FC<PlayAlongReportModalProps> = ({
  report,
  onClose,
  onRetry,
  onPracticeWeakMeasures,
}) => {
  if (!report) return null;

  const grade =
    report.totalScore >= 92
      ? 'S'
      : report.totalScore >= 82
      ? 'A'
      : report.totalScore >= 70
      ? 'B'
      : 'C';

  const problematicNotes = report.results
    .filter((r) => r.status === 'wrong_pitch' || r.status === 'missed')
    .slice(0, 10);

  const timingLabel =
    Math.abs(report.avgTimingOffsetMs) <= 20
      ? '节奏稳健'
      : report.avgTimingOffsetMs < 0
      ? `整体偏抢拍 ${Math.abs(report.avgTimingOffsetMs)}ms`
      : `整体偏慢拍 +${report.avgTimingOffsetMs}ms`;

  return (
    <div className="report-backdrop" role="dialog" aria-modal="true" aria-label="跟节奏复盘报告">
      <div className="report-card">
        <div className="report-header">
          <div>
            <h3>跟节奏练习复盘</h3>
            <p className="report-subtitle">总分 = 音准 (70%) + 节奏 (30%)</p>
          </div>
          <div className={`report-grade grade-${grade}`}>{grade}</div>
        </div>

        <div className="report-kpi-grid">
          <div className="report-kpi">
            <span className="kpi-label">综合得分</span>
            <strong className="kpi-val">{report.totalScore}</strong>
          </div>
          <div className="report-kpi">
            <span className="kpi-label">音准得分 (70%)</span>
            <strong className="kpi-val kpi-blue">{report.pitchScore}</strong>
          </div>
          <div className="report-kpi">
            <span className="kpi-label">节奏得分 (30%)</span>
            <strong className="kpi-val kpi-amber">{report.rhythmScore}</strong>
          </div>
        </div>

        <div className="report-stats-row">
          <span className="stat-chip stat-perfect">完美 {report.perfectCount}</span>
          <span className="stat-chip stat-good">良好 {report.goodCount}</span>
          <span className="stat-chip stat-wrong">错音 {report.wrongPitchCount}</span>
          <span className="stat-chip stat-missed">漏吹 {report.missedCount}</span>
        </div>

        <div className="report-diag-line">
          <span>节奏倾向：{timingLabel}</span>
          <span>平均音准偏差：±{report.avgAbsCentsError}¢</span>
        </div>

        {problematicNotes.length > 0 && (
          <div className="report-issues">
            <div className="issues-title">需重点攻克的错音 / 漏吹</div>
            <div className="issues-list">
              {problematicNotes.map((item) => (
                <div key={item.noteIndex} className="issue-row">
                  <span>第 {item.measureNumber} 小节</span>
                  <strong>{item.expectedPitchName}</strong>
                  <span className={`issue-tag issue-${item.status}`}>
                    {item.status === 'missed'
                      ? '漏吹'
                      : `偏差 ${item.centsError !== null ? `${item.centsError > 0 ? '+' : ''}${item.centsError}¢` : ''}`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="report-actions">
          {report.weakMeasures.length > 0 && (
            <button
              type="button"
              className="report-btn report-btn-loop"
              onClick={() =>
                onPracticeWeakMeasures(
                  report.weakMeasures[0],
                  report.weakMeasures[report.weakMeasures.length - 1]
                )
              }
            >
              AB循环攻克第 {report.weakMeasures[0]}~
              {report.weakMeasures[report.weakMeasures.length - 1]} 小节
            </button>
          )}
          <button type="button" className="report-btn report-btn-primary" onClick={onRetry}>
            再来一遍
          </button>
          <button type="button" className="report-btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
};
