import { useState } from 'react';
import type { Iteration, Question, Role } from '../types.ts';
import { Modal } from './Modal.tsx';
import { button, field } from './ui.ts';

interface Props {
  iteration: Iteration;
  question: Question;
  role: Role;
  onAnswer: (answer: string, expectedRevision: number) => void;
  onDefer: (reason: string, expectedRevision: number) => void;
  onClose: () => void;
}

/** Not a text, so that no option an agent writes can be the same. */
const OTHER: unique symbol = Symbol('an answer in own words');

export function ClarifyDialog({ iteration, question, role, onAnswer, onDefer, onClose }: Props) {
  const [seen] = useState(iteration.revision);
  const [choice, setChoice] = useState<string | typeof OTHER>(question.options.includes(question.recommended) ? question.recommended : '');
  // Many or long answers stand beside each other, so that all of them can be compared without scrolling.
  const roomy = question.options.length > 3 || [question.context, ...question.options].some((t) => t.length > 90);
  const choices: (string | typeof OTHER)[] = [...new Set(question.options), OTHER];
  const [custom, setCustom] = useState('');
  const [deferring, setDeferring] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const canAct = role === 'owner' || role === 'approver' || role === 'operator';

  function submit() {
    if (deferring) {
      if (!reason.trim()) return setError('Say what this is waiting for.');
      return onDefer(reason.trim(), seen);
    }
    const answer = choice === OTHER ? custom.trim() : choice;
    if (!answer) return setError('Write an answer, or pick one of the options.');
    onAnswer(answer, seen);
  }

  const footer = (
    <>
      <button type="button" className={button.secondary} disabled={!canAct} onClick={() => { setError(null); setDeferring(!deferring); }}>
        {deferring ? 'Back' : 'Defer as blocker'}
      </button>
      <button type="button" className={deferring ? button.danger : button.primary} disabled={!canAct} onClick={submit}>
        {deferring ? 'Block the iteration' : 'Submit answer'}
      </button>
    </>
  );

  return (
    <Modal size={roomy ? 'medium' : 'narrow'} eyebrow={`${question.id} · ${iteration.id}`} title={question.question} onClose={onClose} error={error} dirty={custom.trim() !== '' || reason.trim() !== ''} footer={footer}>
      <p className="font-body text-body-sm text-foreground-muted">{question.context}</p>
      {deferring ? (
        <label className="flex flex-col gap-xs font-label text-label text-foreground">
          What is this waiting for?
          <textarea className={field} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      ) : (
        <fieldset className={`grid grid-cols-1 ${roomy ? 'md:grid-cols-2' : ''} gap-sm`}>
          <legend className="sr-only">Answer options</legend>
          {choices.map((option, i) => (
            <label key={i} className={`flex items-center gap-sm rounded-md p-md cursor-pointer border transition-colors duration-state-change ${choice === option ? 'bg-primary-muted border-primary' : 'bg-surface-sunken border-border hover:border-border-strong'}`}>
              <input type="radio" name="answer" checked={choice === option} onChange={() => setChoice(option)} />
              <span className="font-body text-body-sm text-foreground">
                {option === OTHER ? 'Something else' : option}
                {option === question.recommended && <span className="ml-sm bg-accent-muted text-on-accent-muted font-label text-label px-sm py-xs rounded-full">Recommended</span>}
              </span>
            </label>
          ))}
          {choice === OTHER && (
            <label className={`flex flex-col gap-xs font-label text-label text-foreground ${roomy ? 'md:col-span-2' : ''}`}>
              Your answer
              <textarea className={field} rows={2} value={custom} onChange={(e) => setCustom(e.target.value)} />
            </label>
          )}
        </fieldset>
      )}
    </Modal>
  );
}
