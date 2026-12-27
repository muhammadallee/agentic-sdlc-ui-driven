import { build } from '../../../ui/node_modules/vite/dist/node/index.js';
import tailwind from '../../../ui/node_modules/@tailwindcss/vite/dist/index.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
const read = p => readFileSync(p, 'utf8');
const root = process.cwd();
const { output } = await build({ root, configFile: false, cacheDir: '.cache', publicDir: false,
    plugins: [{ name: 'offline', enforce: 'pre',
            transform(code, id) { if (id.replaceAll('\\', '/').endsWith('/ui/src/index.css'))
                return code + '\n@source "./";'; }
        }, tailwind()], resolve: { alias: { 'lucide-react': resolve('../../../ui/node_modules/lucide-react'), react: resolve('../../../ui/node_modules/react'), 'react-dom': resolve('../../../ui/node_modules/react-dom') } },
    oxc: { jsx: { runtime: 'automatic' } }, define: {  'process.env.NODE_ENV': '"production"' },
    build: { write: false, outDir: 'out', assetsInlineLimit: 1e9, cssCodeSplit: false, rollupOptions: { input: resolve('src/main.tsx'), output: { format: 'iife' } } } });
const css = output.find(x => x.fileName.endsWith('.css')).source;
const js = output.find(x => x.type === 'chunk').code;
if (/url\((?!["']?data:)/.test(css))
    throw Error('external CSS asset');
const page = read('../../../ui/index.html').replace(/<script.*<\/script>/, '').replace('</head>', () => '<style>' + css + '</style></head>');

writeFileSync("index.html",page.replace("</body>",()=>"<script>"+js.replaceAll("</script","<\\/script")+"</script></body>"))
