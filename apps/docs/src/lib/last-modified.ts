import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gitConfig } from './shared';

const run = promisify(execFile);

async function git(...args: string[]) {
  const { stdout } = await run('git', args);
  return stdout.trim();
}

const isShallow = async () =>
  (await git('rev-parse', '--is-shallow-repository')) !== 'false';

/**
 * Vercel clones only the newest commits. In a clone like that, git dates every
 * older file to the oldest commit it has, so the rest is fetched first.
 */
async function hasFullHistory() {
  if (!(await isShallow())) return true;

  const { user, repo } = gitConfig;
  const head = await git('rev-parse', 'HEAD');
  await git('fetch', '--quiet', '--unshallow', `https://github.com/${user}/${repo}.git`, head);

  return !(await isShallow());
}

/**
 * When each content file was last committed, keyed by its path in
 * `content/docs`. Empty when the full history is unavailable: search engines
 * stop trusting a sitemap whose dates are wrong, so no date beats a bad one.
 */
export async function getLastModified(paths: string[]) {
  const dates = new Map<string, Date>();

  try {
    if (!(await hasFullHistory())) return dates;

    await Promise.all(
      paths.map(async (path) => {
        const committed = await git('log', '-1', '--format=%cI', '--', `content/docs/${path}`);
        if (committed) dates.set(path, new Date(committed));
      }),
    );
  } catch (error) {
    console.warn('Sitemap dates left out: could not read the git history.', error);
    dates.clear();
  }

  return dates;
}
