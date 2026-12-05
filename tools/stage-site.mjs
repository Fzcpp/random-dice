import { cpSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 只把浏览器需要的文件复制到 site/。
 * 总站构建脚本会把 site/ 整体复制到 site/games/random-dice/。
 */
const root = process.cwd();
const site = join(root, 'site');

rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });

copyFileSync(join(root, 'game.html'), join(site, 'game.html'));
copyFileSync(join(root, 'cover.svg'), join(site, 'cover.svg'));
cpSync(join(root, 'styles'), join(site, 'styles'), { recursive: true });

if (!existsSync(join(root, 'dist', 'game.js'))) {
  throw new Error('dist/game.js 不存在，请先执行 npm run build');
}
cpSync(join(root, 'dist'), join(site, 'dist'), { recursive: true });

const models = join(root, 'assets', 'models', 'generated');
if (existsSync(models)) {
  cpSync(models, join(site, 'assets', 'models'), { recursive: true });
}

writeFileSync(join(site, '.nojekyll'), '');
console.log('random-dice staged to site/');
