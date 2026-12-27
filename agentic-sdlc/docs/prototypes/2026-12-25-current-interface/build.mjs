import { build } from '../../../ui/node_modules/vite/dist/node/index.js';
import tailwind from '../../../ui/node_modules/@tailwindcss/vite/dist/index.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
const read = p => readFileSync(p, 'utf8');
const engine = p => read('../../../engine/src/' + p + '.ts');
const stages = engine('guidelines/guidelines').split('export const STAGES = [')[1].split(']')[0].match(/[a-z-]+/g);
const guidelines = ['global', ...stages].flatMap(folder => readdirSync('../../../guidelines/' + folder).sort().filter(f => f.endsWith('.md') && f !== 'README.md').map(f => {
    const path = folder + '/' + f;
    const sha256 = createHash('sha256').update(read('../../../guidelines/' + path).replaceAll('\r\n', '\n')).digest('hex');
    return { path, sha256 };
}));
const root = process.cwd();
const { output } = await build({ root, configFile: false, cacheDir: '.cache', publicDir: false,
    plugins: [{ name: 'offline', enforce: 'pre',
            resolveId(id) { if (['node:crypto', 'virtual:data'].includes(id))
                return '\0' + id; },
            load(id) {
                if (id === '\0node:crypto')
                    return 'export function createHash(){let h=0;return {update(s){for(let c of s)h=Math.imul(31,h)+c.charCodeAt(0);return this},digest(){return (h>>>0).toString(16).padStart(8,"0").repeat(8)}}}';
                if (id === '\0virtual:data')
                    return 'import {z} from "' + resolve('../../../engine/node_modules/zod/index.js').replaceAll('\\', '/') + '";import {rolesOf} from "' + resolve('../../../engine/src/engine/scope.ts').replaceAll('\\', '/') + '";export ' + engine('engine/engine').replace(/doc: Pick<IterationDoc, 'scope'>\): Question\[\]/, 'doc)').match(/function simulatedQuestions[\s\S]*?\n}/)[0] + '\n' + engine('gitlab/service').match(/const segment[\s\S]*?const ApplyInput[^\n]+/)[0] + '\nexport {Input};';
            },
            transform(code, id) { if (id.replaceAll('\\', '/').endsWith('/ui/src/index.css'))
                return code + '\n@source "./";'; }
        }, tailwind()], resolve: { alias: { react: resolve('../../../ui/node_modules/react'), 'react-dom': resolve('../../../ui/node_modules/react-dom') } },
    oxc: { jsx: { runtime: 'automatic' } }, define: { __GUIDES__: JSON.stringify(guidelines), 'process.env.NODE_ENV': '"production"' },
    build: { write: false, outDir: 'out', assetsInlineLimit: 1e9, cssCodeSplit: false, rollupOptions: { input: resolve('src/main.tsx'), output: { format: 'iife' } } } });
const css = output.find(x => x.fileName.endsWith('.css')).source;
const js = output.find(x => x.type === 'chunk').code;
if (/url\((?!["']?data:)/.test(css))
    throw Error('external CSS asset');
const page = read('../../../ui/index.html').replace(/<script.*<\/script>/, '').replace('</head>', () => '<style>' + css + '</style></head>');
writeFileSync('index.html', read('src/guide.html').replace('/*payload*/', () => ('const markup=' + JSON.stringify(page) + ',bundle=' + JSON.stringify(js)).replaceAll('<', '\\u003c')));
