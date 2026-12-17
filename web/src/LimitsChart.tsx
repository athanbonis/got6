import type { LimitsSample } from "../../src/shared/limitsHistory.js"
import { chartModel, collectingText } from "./limitsChartModel.js"

// One account's 5-hour window over the last 7 days, thin bars, one per window, as high as its peak.
export function LimitsChart({ samples, now }: { samples: readonly LimitsSample[]; now: number }) {
  const collecting = collectingText(samples, now)
  const model = chartModel(samples, now)
  return (
    <div className="limits-chart">
      <p className="muted small">Last 7 days, 5-hour window</p>
      {collecting !== null ? (
        <p className="muted small">{collecting}</p>
      ) : (
        <div role="img" aria-label="5-hour window used, last 7 days">
          <div className="limits-plot">
            {model.grid.map((line) => (
              <div key={line.label} className="limits-grid" style={{ top: `${line.top}%` }} />
            ))}
            {model.bars.map((bar, index) => (
              <i key={index} className="limits-bar" style={{ left: `${bar.left}%`, height: `${bar.percent}%` }} />
            ))}
            {model.grid.map((line) => (
              <span key={line.label} className="limits-y" style={{ top: `${line.top}%` }}>
                {line.label}
              </span>
            ))}
          </div>
          <div className="limits-days">
            {model.days.map((day, index) => (
              <span key={index} style={{ left: `${day.left}%` }}>
                {day.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
