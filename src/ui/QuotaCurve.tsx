import { useState } from "preact/hooks";
import type { Sample } from "../core/quota-history.ts";
import type { quotaLabels } from "./QuotaPanel.tsx";

export const percent = (n: number) => `${Number(n.toFixed(1))}%`;

export function QuotaCurve({
  samples,
  date,
  t,
  title,
}: {
  samples: Sample[];
  date: Intl.DateTimeFormat;
  t: ReturnType<typeof quotaLabels>["t"];
  title: string;
}) {
  const [selection, select] = useState<number | null>(null);
  const [table, showTable] = useState(false);
  const start = samples[0][0];
  const end = samples[samples.length - 1][0];
  const x = (time: number) => ((time - start) * 100) / (end - start);
  const [at, used] = samples[Math.min(selection ?? samples.length - 1, samples.length - 1)];
  const caption = `${title} · ${t("localUsage")}`;
  const value = `${date.format(at)} · ${percent(used)}`;
  return (
    <dd class="t3p-quota-curve">
      <div class="t3p-quota-caption">
        <span>{t("localUsage")}</span>
        <button type="button" onClick={() => showTable(!table)}>
          {t(table ? "chart" : "table")}
        </button>
      </div>
      {table ? (
        <div class="t3p-quota-table" tabIndex={0}>
          <table aria-label={caption}>
            <thead>
              <tr>
                <th>{t("sampleTime")}</th>
                <th>{t("used")}</th>
              </tr>
            </thead>
            <tbody>
              {samples.map(([time, amount]) => (
                <tr key={time}>
                  <td>{date.format(time)}</td>
                  <td>{percent(amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div
            class="t3p-quota-plot"
            role="slider"
            tabIndex={0}
            aria-label={caption}
            aria-valuemin={start}
            aria-valuemax={end}
            aria-valuenow={at}
            aria-valuetext={value}
            onPointerMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const target = start + ((end - start) * (event.clientX - box.left)) / box.width;
              select(
                samples.reduce(
                  (best, [time], index) =>
                    Math.abs(time - target) < Math.abs(samples[best][0] - target) ? index : best,
                  0,
                ),
              );
            }}
            onPointerLeave={() => select(null)}
            onBlur={() => select(null)}
            onKeyDown={(event) => {
              const last = samples.length - 1;
              const index = selection ?? last;
              switch (event.key) {
                case "Home":
                  select(0);
                  break;
                case "End":
                  select(last);
                  break;
                case "ArrowLeft":
                case "ArrowDown":
                  select(Math.max(0, index - 1));
                  break;
                case "ArrowRight":
                case "ArrowUp":
                  select(Math.min(last, index + 1));
                  break;
                default:
                  return;
              }
              event.preventDefault();
            }}
          >
            <span aria-hidden="true">100%</span>
            <span aria-hidden="true">0%</span>
            <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
              <polyline
                points={samples.map(([time, amount]) => `${x(time)},${100 - amount}`).join(" ")}
                stroke="currentColor"
                stroke-width="2"
                vector-effect="non-scaling-stroke"
                fill="none"
              />
            </svg>
            <i aria-hidden="true" style={{ left: `${x(at)}%`, "--level": `${100 - used}%` }} />
          </div>
          <div class="t3p-quota-caption">
            {selection === null ? (
              <>
                <span>{date.format(start)}</span>
                <span>{date.format(end)}</span>
              </>
            ) : (
              <span>{value}</span>
            )}
          </div>
        </>
      )}
    </dd>
  );
}
