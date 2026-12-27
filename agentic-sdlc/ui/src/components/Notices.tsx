import { askForNotices, stopNotices, useNoticeState } from '../useNotices.ts';
import { button, note } from './ui.ts';

const says = {
  on: 'Your browser tells you when an iteration needs you, while this page is open in a tab you are not looking at.',
  off: 'Your browser can tell you when an iteration needs you, while this page is open in a tab you are not looking at. It only shows the number of the iteration.',
  refused: 'There are no notices, because your browser was told not to allow them for this page. You can change that in the settings of the browser. The number in the title of the tab still shows how many iterations need you.',
  unsupported: 'This browser cannot show notices. The number in the title of the tab still shows how many iterations need you.',
};
export function Notices() {
  const state = useNoticeState();
  return (
    <section aria-labelledby="notices-heading" className="flex flex-col items-start gap-sm">
      <h3 id="notices-heading" className="font-h3 text-h3 text-foreground">Notices</h3>
      <p className={note}>{says[state]}</p>
      {state === 'off' && <button type="button" className={button.secondary} onClick={() => void askForNotices()}>Tell me when I am needed</button>}
      {state === 'on' && <button type="button" className={button.secondary} onClick={stopNotices}>Stop telling me</button>}
    </section>
  );
}
