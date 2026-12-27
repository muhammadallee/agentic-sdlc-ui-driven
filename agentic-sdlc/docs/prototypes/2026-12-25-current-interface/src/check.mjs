import { chromium } from '../../../../ui/node_modules/@playwright/test/index.mjs';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1640, height: 940 } });
page.on('pageerror', e => console.log(e.message, e.stack?.slice(0, 250)));
page.on('console', m => { if (m.type() === 'error')
    console.log(m.text().slice(0, 200)); });
await page.route(/^https?:/, r => { console.log('unexpected request'); return r.abort(); });
page.setDefaultTimeout(4400);
const f = page.frameLocator('iframe'), btn = name => f.getByRole('button', { name, exact: true }), click = async (name) => { await btn(name).click(); console.log(name); };
try {
    await page.goto(new URL('../index.html', import.meta.url).href);
    if (process.argv[2] !== 'seeds') {
        await click('New workspace');
        await f.getByLabel('Workspace name').fill('Shop');
        await click('Create workspace');
        await click('Open GitLab settings');
        await page.locator('#pretend').click();
        await f.locator('main input').first().fill('https://gitlab.example.test');
        await f.locator('main input').nth(1).fill('team');
        await click('Save GitLab settings');
        await page.waitForTimeout(300);
        await click('Manage');
        await f.getByRole('menuitem', { name: 'Workspaces' }).click();
        await click('Set up GitLab');
        await click('Preview');
        await click('Confirm and create');
        await page.waitForTimeout(350);
        if (['live', 'blocked'].includes(process.argv[2])) {
            await click('Open Oracle settings');
            await f.getByPlaceholder(/db.example/).fill('db.example.test:1521/SHOP');
            await click('Save Oracle settings');
            await page.waitForTimeout(350);
            await click('Manage');
            await f.getByRole('menuitem', { name: 'Workspaces' }).click();
            await click('Add the schema');
            await f.getByLabel(/^Schema/).fill('SHOP');
            await click('Save database');
            await click('Test the connection');
            if (process.argv[2] === 'live')
                for (const value of ['repos', 'checks']) {
                    await page.selectOption('#task', { value });
                    await page.locator('#pretend').click();
                }
        }
        await click('Start a new iteration');
        if (['live', 'blocked'].includes(process.argv[2]))
            await f.getByText('Live', { exact: true }).last().click();
        await click('Continue');
        await f.getByLabel('Title').fill('Products');
        await f.getByLabel('Requirements', { exact: true }).fill('List products and save new ones.');
        let gate = 0;
        for (const s of ['Create iteration', 'Start', 'Approve', 'Submit answer', 'Submit answer', 'Approve', 'Confirm architecture', 'Approve', 'Approve', 'Approve']) {
            if (s === 'Start' && process.argv[2])
                await f.getByText('Live run', { exact: true }).first().waitFor();
            await click(s);
            if (s === 'Approve' && process.argv[2] === 'blocked' && ++gate === 4) {
                for (const value of ['repos', 'checks']) {
                    await btn('Blocker resolved, continue').waitFor();
                    console.log((await page.locator('#events p').first().innerText()).slice(0, 90));
                    await page.selectOption('#task', { value });
                    await page.locator('#pretend').click();
                    await click('Blocker resolved, continue');
                    await page.waitForTimeout(400);
                }
            }
        }
        await f.getByTestId('state-pill').filter({ hasText: /completed/i }).first().waitFor();
        console.log('finished');
        await click('Details');
        await f.getByRole('navigation', { name: 'Details' }).getByRole('button', { name: 'Code' }).click();
        await page.waitForTimeout(500);
        console.log('Code', (await f.locator('main').innerText()).slice(-100));
        await f.getByRole('navigation', { name: 'Details' }).getByRole('button', { name: 'Artifacts' }).click();
        await page.waitForTimeout(500);
        console.log('Artifacts', (await f.locator('main').innerText()).slice(-100));
        if (process.argv[2]) {
            await click('Manage');
            await f.getByRole('menuitem', { name: 'Releases' }).click();
            await page.selectOption('#task', { value: 'release' });
            await page.locator('#pretend').click();
            await click('Review the next release');
            await click('Authorize release 1.0.0.0');
            await page.locator('#events').getByText(/PUBLISHED/).waitFor({ timeout: 10000 });
            console.log('Published');
        }
    }
}
catch (e) {
    console.log(e.message.slice(0, 300), (await f.locator('body').innerText()).slice(-1200), await page.locator('#events').innerText());
    process.exitCode = 1;
}
if (process.argv[2] === "seeds")
    for (let i = 1; i <= 5; i++) {
        await page.selectOption('#scene', { index: i });
        await f.getByRole('button', { name: 'Manage', exact: true }).waitFor({ timeout: 4000 }).catch(async () => console.log('stuck', await page.locator('#facts').innerText(), await f.locator('body').evaluate(b => [b.ownerDocument.readyState, b.ownerDocument.defaultView.scenario])));
        console.log(i, (await f.locator('body').innerText()).slice(-80));
    }
if (process.argv[2] === 'seeds') {
    await page.locator('#draft').fill('Example note');
    await page.locator('#add').click();
    console.log(await page.locator('#notes').innerText());
    await page.locator('#hide').click();
    await page.locator('#toggle').click();
    await f.getByRole('dialog').press('Escape');
    await click('Manage');
    await f.getByRole('menuitem', {name:'Releases'}).click();
    await click('Review the next release');
    await btn('Authorize release 1.0.0.0').waitFor();
    console.log('Ready to authorize', await btn('Authorize release 1.0.0.0').isEnabled());
}
await browser.close();
