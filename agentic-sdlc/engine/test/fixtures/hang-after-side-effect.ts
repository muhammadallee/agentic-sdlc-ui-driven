// Runs one engine step and hangs right after the side effect, before the outcome is committed.
import { openEngine } from '../../src/index.ts';

const dataDir = process.argv[2];
if (!dataDir) throw new Error('usage: hang-after-side-effect.ts <dataDir>');
const engine = openEngine({
  dataDir,
  hooks: {
    afterSideEffect: () => {
      process.stdout.write('SIDE_EFFECT_DONE\n');
      return new Promise<void>(() => setInterval(() => {}, 1000));
    },
  },
});
await engine.step();
