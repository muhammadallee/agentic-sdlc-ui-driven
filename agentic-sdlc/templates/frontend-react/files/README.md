# {{name}}

React 19, TypeScript (strict), Vite. The end-to-end tests run against the real backend and its Oracle database through a proxy that plays the gateway (see vite.config.ts):

    GATEWAY_BASIC_USER=... GATEWAY_BASIC_PASSWORD=... BACKEND_URL=http://127.0.0.1:8080 npx playwright test

`npm ci` installs exactly what `package-lock.json` pins.
