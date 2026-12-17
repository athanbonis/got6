import type { LimitsSample } from "../../src/shared/limitsHistory.js"
import { chartModel, collectingText } from "./limitsChartModel.js"

// One account's 5-hour window over the last 7 days, a single muted line.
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
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {model.grid.map((line) => (
                <line key={line.label} x1="0" x2="100" y1={line.top} y2={line.top} className="limits-grid" vectorEffect="non-scaling-stroke" />
              ))}
              {model.paths.map((path, index) => (
                <path key={index} d={path} className="limits-line" vectorEffect="non-scaling-stroke" />
              ))}
            </svg>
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
