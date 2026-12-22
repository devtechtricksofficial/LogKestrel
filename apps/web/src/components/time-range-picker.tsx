import { CalendarClock, Check } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime } from '../lib/format.ts';
import { PRESETS, type Preset, type RangeSelection, resolveRange } from '../lib/time-range.ts';
import { menuItemClass, Popover } from './menu.tsx';
import { Button, Field, inputClass } from './ui.tsx';

/** Date → the local "YYYY-MM-DDTHH:mm" that datetime-local inputs use. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function CustomRange({ value, onApply }: { value: RangeSelection; onApply: (r: RangeSelection) => void }) {
  const [initial] = useState(() => resolveRange(value));
  const [from, setFrom] = useState(toLocalInput(initial.from));
  const [to, setTo] = useState(toLocalInput(initial.to));
  const valid = from !== '' && to !== '' && from < to;
  return (
    <form
      className="mt-1.5 grid gap-3 border-t p-2.5 pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onApply({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
      }}
    >
      <Field label="From">
        {(p) => (
          <input
            {...p}
            type="datetime-local"
            className={inputClass}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        )}
      </Field>
      <Field label="To" error={valid ? null : 'Pick an end after the start.'}>
        {(p) => (
          <input
            {...p}
            type="datetime-local"
            className={inputClass}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" disabled={!valid}>
        Use this range
      </Button>
    </form>
  );
}

export function TimeRangePicker({
  value,
  onChange,
}: {
  value: RangeSelection;
  onChange: (r: RangeSelection) => void;
}) {
  const label =
    'preset' in value
      ? PRESETS[value.preset].label
      : `${formatDateTime(value.from)} to ${
          value.from.slice(0, 10) === value.to.slice(0, 10)
            ? formatDateTime(value.to).split(', ')[1]
            : formatDateTime(value.to)
        }`;
  return (
    <Popover
      trigger={
        <>
          <CalendarClock size={16} aria-hidden />
          {label}
        </>
      }
    >
      {(close) => {
        const apply = (r: RangeSelection) => {
          onChange(r);
          close();
        };
        return (
          <>
            {(Object.keys(PRESETS) as Preset[]).map((preset) => {
              const selected = 'preset' in value && value.preset === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={selected}
                  className={menuItemClass}
                  onClick={() => apply({ preset })}
                >
                  {PRESETS[preset].label}
                  {selected && <Check size={16} strokeWidth={3} aria-hidden />}
                </button>
              );
            })}
            <CustomRange value={value} onApply={apply} />
          </>
        );
      }}
    </Popover>
  );
}
