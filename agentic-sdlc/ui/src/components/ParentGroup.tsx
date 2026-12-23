import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { Select } from './Select.tsx';
import { field, note } from './ui.ts';

/** The group the projects go into, chosen from the ones GitLab has. It can also be typed, for when GitLab cannot be asked. */
export function ParentGroup({ id, baseUrl, value, disabled, onChange, hint }: { id: string; baseUrl: string; value: string; disabled: boolean; onChange: (path: string) => void; hint: string }) {
  const [groups, setGroups] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const address = baseUrl.trim();
  useEffect(() => {
    setGroups(null);
    setProblem(null);
    if (disabled || !/^https?:\/\/[^/\s]+/.test(address)) return;
    let current = true;
    // Waits for a pause while the address is typed.
    const timer = window.setTimeout(() => {
      api.gitlabGroups(address).then((g) => { if (current) setGroups(g); }, (e: Error) => { if (current) setProblem(e.message); });
    }, 400);
    return () => { current = false; window.clearTimeout(timer); };
  }, [address, disabled]);
  const listed = groups !== null && groups.length > 0 && !typing;
  const paths = groups && value && !groups.includes(value) ? [value, ...groups] : groups ?? [];
  return (
    <div className="flex flex-col gap-xs">
      <label htmlFor={id} className="font-label text-label text-foreground">Parent group</label>
      {listed
        ? <Select id={id} value={value} disabled={disabled} onChange={onChange} options={paths.map((p) => ({ value: p, label: p }))} />
        : <input id={id} className={field} required placeholder="For example my-org/products" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />}
      <span className={note}>
        {hint}{' '}
        {problem ? `The list of groups could not be loaded, so type the path. ${problem}` : groups?.length === 0 ? 'The token sees no group you may create projects in, so type the path.' : ''}
        {groups !== null && groups.length > 0 && <button type="button" className="text-primary underline cursor-pointer" disabled={disabled} onClick={() => setTyping(!typing)}>{typing ? 'Choose from the list' : 'Type it instead'}</button>}
      </span>
    </div>
  );
}
