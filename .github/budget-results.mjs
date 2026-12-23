import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { parse } from 'yaml';
import { array, object, text } from './validation.mjs';
import { evaluate, interpolate, matrixRows, root, truthy, workflows } from './workflow-graph.mjs';

/** The collector's grants, exactly: read the run's artifacts and post its one comment. */
const collectorPermissions = { contents: 'read', actions: 'read', 'pull-requests': 'write' };
const collectorAction = /^nickderobertis\/onebudgetspec-github-action@v\d+\.\d+\.\d+$/;
const uploadAction = /^actions\/upload-artifact@/;
/** Directories the action never reads production budgets from. */
const fixtureDirectory = /(^|\/)(fixture|fixtures|__fixtures__|testdata|conformance)\//;

/** @typedef {NonNullable<import('./contracts.js').Job['steps']>[number]} Step */
/** @typedef {{ target: string, report: string, workflow: string, job: string }} Measured */
/** @typedef {{ budgets: string[], measured?: Measured, notMeasured?: string }} Entry */
/** @typedef {{ root: string, targets: Record<string, Record<string, unknown>> }} Project */
/**
 * @typedef {{
 *   list: Record<string, Entry>,
 *   budgetsFiles: Record<string, string[]>,
 *   workflows: Record<string, import('./contracts.js').Workflow>,
 *   projects: Record<string, Project>,
 *   targetDefaults: Record<string, Record<string, unknown>>,
 *   recipes: Record<string, string>,
 *   requiredContexts: string[],
 * }} Sources
 */

/** @param {unknown} value @param {string} site @returns {Entry} */
function entry(value, site) {
  const document = object(value, site);
  const budgets = array(document.budgets, `${site}.budgets`, text);
  if ((document.measured === undefined) === (document.not_measured === undefined)) throw new Error(`${site} must give exactly one of measured or not_measured`);
  if (document.not_measured !== undefined) return { budgets, notMeasured: text(document.not_measured, `${site}.not_measured`) };
  const measured = object(document.measured, `${site}.measured`);
  return { budgets, measured: { target: text(measured.target, `${site}.measured.target`), report: text(measured.report, `${site}.measured.report`), workflow: text(measured.workflow, `${site}.measured.workflow`), job: text(measured.job, `${site}.measured.job`) } };
}

/** @param {string} directory @returns {Sources} */
export function readSources(directory = root) {
  const tracked = (/** @type {string} */ pattern) => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', pattern], { cwd: directory, encoding: 'utf8' }).split('\n').filter(Boolean);
  const listed = object(parse(readFileSync(resolve(directory, '.github/budget-results.yaml'), 'utf8')), 'budget results list');
  if (listed.schema_version !== 1) throw new Error('.github/budget-results.yaml must declare schema_version: 1');
  const list = Object.fromEntries(Object.entries(object(listed.files, 'budget results list files')).map(([file, value]) => [file, entry(value, `budget results list ${file}`)]));
  const budgetsFiles = Object.fromEntries(tracked(':(glob)**/budgets.yaml').filter(file => !fixtureDirectory.test(file)).map(file => {
    const document = object(parse(readFileSync(resolve(directory, file), 'utf8')), file);
    return [file, array(document.budgets, `${file} budgets`, (value, site) => text(object(value, site).id, `${site}.id`))];
  }));
  const projects = Object.fromEntries(tracked(':(glob)**/project.json').map(file => {
    const document = object(JSON.parse(readFileSync(resolve(directory, file), 'utf8')), file);
    const targets = Object.fromEntries(Object.entries(object(document.targets ?? {}, `${file} targets`)).map(([name, target]) => [name, object(target, `${file} target ${name}`)]));
    return [text(document.name, `${file} name`), { root: dirname(file), targets }];
  }));
  const nx = object(JSON.parse(readFileSync(resolve(directory, 'nx.json'), 'utf8')), 'nx.json');
  const targetDefaults = Object.fromEntries(Object.entries(object(nx.targetDefaults ?? {}, 'nx.json targetDefaults')).map(([name, target]) => [name, object(target, `nx.json targetDefaults ${name}`)]));
  const recipes = Object.fromEntries([...readFileSync(resolve(directory, 'justfile'), 'utf8').matchAll(/^([\w-]+)[^\n:]*:\n((?:[ \t]+[^\n]*\n?)*)/gm)].map(match => [match[1] ?? '', match[2] ?? '']));
  // Branch protection's names are kept by the workflow contract test, whose list the operator reconciles with GitHub.
  const contract = readFileSync(resolve(directory, 'scripts/workflow-contract.test.ts'), 'utf8').match(/const requiredContexts = \[([\s\S]*?)\] as const;/);
  if (!contract?.[1]) throw new Error('scripts/workflow-contract.test.ts no longer declares requiredContexts; restore it');
  const requiredContexts = [...contract[1].matchAll(/"([^"]+)"/g)].map(match => match[1] ?? '');
  return { list, budgetsFiles, workflows: workflows(resolve(directory, '.github/workflows')), projects, targetDefaults, recipes, requiredContexts };
}

/** A workflow or job key the shared validator passes through unchecked; each caller validates it. @param {object} document @param {string} key @returns {unknown} */
function field(document, key) { return /** @type {Record<string, unknown>} */ (document)[key]; }
/** @param {string} path @param {string} projectRoot */
function workspacePath(path, projectRoot) {
  return posix.normalize(path.replace('{workspaceRoot}/', '').replace('{projectRoot}', projectRoot)).replace(/\/$/, '');
}
/** @param {string} report @param {string} path */
function covers(report, path) {
  const normalized = posix.normalize(path).replace(/\/$/, '');
  return report === normalized || report.startsWith(`${normalized}/`);
}
/** @param {string} command @param {string} report */
function savesReport(command, report) {
  const words = command.split(/\s+/);
  return words.some((word, index) => (word === '--save-results' && words[index + 1] === report) || word === `--save-results=${report}`);
}
/** @param {Step} step @param {import('./contracts.js').Context} context @param {string} job */
function runsWith(step, context, job) {
  return truthy(evaluate(withStatus(step.if), { ...context, github: { job, event_name: 'pull_request' } }));
}
/** GitHub runs a step or job whose condition names no status function only after everything before it succeeded. @param {string | undefined} source */
function withStatus(source) {
  const condition = String(source ?? '').replace(/^\$\{\{([\s\S]*)\}\}$/, '$1').trim();
  return /\b(always|success|failure|cancelled)\s*\(/.test(condition) ? condition : `success()${condition ? ` && (${condition})` : ''}`;
}
/** @param {import('./contracts.js').Job | undefined} job @param {string} site @param {string[]} problems */
function collector(job, site, problems) {
  if (!job) { problems.push(`${site} is missing; restore the budget-results collector`); return; }
  const permissions = field(job, 'permissions') === undefined ? undefined : object(field(job, 'permissions'), `${site} permissions`);
  if (JSON.stringify(Object.entries(permissions ?? {}).sort()) !== JSON.stringify(Object.entries(collectorPermissions).sort())) problems.push(`${site} must hold exactly contents: read, actions: read and pull-requests: write`);
  const steps = job.steps ?? [];
  if (steps.some(step => step.run !== undefined)) problems.push(`${site} must run no command of its own: it is collect-only`);
  const action = steps.find(step => collectorAction.test(step.uses ?? ''));
  if (!action) { problems.push(`${site} must use a released nickderobertis/onebudgetspec-github-action`); return; }
  if (action.with?.['collect-only'] !== true) problems.push(`${site} must set collect-only: true, so it runs no budget command and fails on none`);
  if (typeof action.with?.['saved-results-artifacts'] !== 'string') problems.push(`${site} must read saved-results-artifacts`);
  const concurrency = field(job, 'concurrency') === undefined ? undefined : object(field(job, 'concurrency'), `${site} concurrency`);
  if (!concurrency || concurrency['cancel-in-progress'] !== false) problems.push(`${site} must declare a concurrency group that never cancels a run in progress`);
}
/** @param {string} pattern @param {string} name */
function matches(pattern, name) {
  return new RegExp(`^${pattern.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name);
}

/**
 * Every problem with the budget results wiring, empty when every budgets file and budget is listed,
 * every listed report is saved, cached, uploaded after a failure and collected, and the collectors
 * run on every pull request and every push to main without becoming a required check.
 * @param {Sources} sources @returns {string[]}
 */
export function auditBudgetResults(sources) {
  /** @type {string[]} */
  const problems = [];
  for (const file of Object.keys(sources.budgetsFiles)) if (!sources.list[file]) problems.push(`${file} is not in .github/budget-results.yaml; list its target, report and job, or why CI does not measure it`);
  /** @type {Set<string>} */
  const uploads = new Set();
  for (const [file, listed] of Object.entries(sources.list)) {
    const held = sources.budgetsFiles[file];
    if (!held) { problems.push(`.github/budget-results.yaml lists ${file}, which is not a budgets file here; remove it`); continue; }
    for (const id of held) if (!listed.budgets.includes(id)) problems.push(`${file} budget ${id} is not in .github/budget-results.yaml`);
    for (const id of listed.budgets) if (!held.includes(id)) problems.push(`.github/budget-results.yaml lists ${id} under ${file}, which does not hold it`);
    const measured = listed.measured;
    if (!measured) continue;
    const [projectName = '', targetName = ''] = measured.target.split(':');
    const project = sources.projects[projectName];
    const target = project?.targets[targetName];
    if (!project || !target) { problems.push(`${file}: Nx target ${measured.target} does not exist`); continue; }
    const command = text(target.command, `${measured.target} command`);
    if (!command.split(/\s+/).includes(file)) problems.push(`${measured.target} does not check ${file}`);
    if (!savesReport(command, measured.report)) problems.push(`${measured.target} no longer saves its report: its command must pass --save-results ${measured.report}`);
    const defaults = sources.targetDefaults[targetName] ?? {};
    if ((target.cache ?? defaults.cache) === true) {
      const outputs = /** @type {unknown[]} */ (target.outputs ?? defaults.outputs ?? []);
      if (!outputs.some(output => typeof output === 'string' && covers(measured.report, workspacePath(output, project.root)))) problems.push(`${measured.target} is cached but its outputs do not name ${measured.report}, so a cached run would not restore the report`);
    }
    const job = sources.workflows[measured.workflow]?.jobs[measured.job];
    if (!job) { problems.push(`${file}: job ${measured.workflow}:${measured.job} does not exist`); continue; }
    const steps = job.steps ?? [];
    const runs = steps.findIndex(step => [...(step.run ?? '').matchAll(/\bjust ([\w-]+)/g)].some(([, recipe]) => (sources.recipes[recipe ?? ''] ?? '').match(/\bnx (?:affected|run-many) -t ([\w -]+?) --/)?.[1]?.split(' ').includes(targetName)));
    if (runs < 0) problems.push(`${measured.workflow}:${measured.job} does not run ${measured.target}`);
    const name = `budget-check-results-${measured.job}`;
    const upload = steps.findIndex(step => uploadAction.test(step.uses ?? '') && step.with?.name === name && String(step.with.path ?? '').split('\n').some(path => path.trim() && covers(measured.report, path.trim())));
    if (upload < 0) { problems.push(`${measured.workflow}:${measured.job} does not upload ${measured.report} as ${name}`); continue; }
    if (upload < runs) problems.push(`${measured.workflow}:${measured.job} uploads ${name} before it measures`);
    const step = steps[upload];
    if (!step) continue;
    const rows = matrixRows(job.strategy?.matrix);
    /** @param {string} result */
    const uploaders = result => rows.filter(matrix => runsWith(step, { matrix, needs: { measured: { result, outputs: {} } } }, measured.job));
    for (const result of ['success', 'failure']) {
      const uploading = uploaders(result);
      if (uploading.length !== 1 || !/^ubuntu-\d/.test(String(uploading[0]?.os ?? job['runs-on'] ?? '')) || String(uploading[0]?.os ?? job['runs-on']).includes('-arm')) problems.push(`${measured.workflow}:${measured.job} must upload ${name} from its one Linux x86_64 leg ${result === 'failure' ? 'also after a failed check' : 'after a passing check'}`);
    }
    uploads.add(name);
  }
  const pullRequest = sources.workflows['check.yml']?.jobs['budget-results'];
  collector(pullRequest, 'check.yml:budget-results', problems);
  if (pullRequest) {
    const needs = typeof pullRequest.needs === 'string' ? [pullRequest.needs] : pullRequest.needs ?? [];
    for (const measured of Object.values(sources.list).flatMap(listed => listed.measured ?? [])) if (measured.workflow === 'check.yml' && !needs.includes(measured.job)) problems.push(`check.yml:budget-results must run after ${measured.job}`);
    for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
      const context = { github: { event_name: 'pull_request', event: {} }, needs: Object.fromEntries(needs.map(need => [need, { result, outputs: {} }])) };
      if (!truthy(evaluate(withStatus(pullRequest.if), context))) problems.push(`check.yml:budget-results must collect on every pull request, also when ${needs.join(', ')} ended ${result}`);
    }
    const pattern = pullRequest.steps?.find(step => collectorAction.test(step.uses ?? ''))?.with?.['saved-results-artifacts'];
    for (const name of uploads) if (typeof pattern === 'string' && !matches(pattern, name)) problems.push(`check.yml:budget-results does not read ${name}`);
  }
  const pushes = Object.entries(sources.workflows).filter(([, workflow]) => {
    const job = workflow.jobs['budget-results'];
    if (!job || typeof workflow.on !== 'object' || Array.isArray(workflow.on) || !('push' in workflow.on)) return false;
    const needs = typeof job.needs === 'string' ? [job.needs] : job.needs ?? [];
    return truthy(evaluate(withStatus(job.if), { github: { event_name: 'push', ref: 'refs/heads/main', event: {} }, needs: Object.fromEntries(needs.map(need => [need, { result: 'success', outputs: {} }])) }));
  });
  if (pushes.length !== 1) problems.push('exactly one workflow must collect budget results on pushes to main');
  for (const [file, workflow] of pushes) {
    const on = /** @type {Record<string, { branches?: string[] } | null>} */ (workflow.on);
    if (Object.keys(on).join() !== 'push' || on.push?.branches?.join() !== 'main') problems.push(`${file} must run only on pushes to main, so no other event shares its groups`);
    const job = workflow.jobs['budget-results'];
    collector(job, `${file}:budget-results`, problems);
    if (Object.keys(workflow.jobs).length !== 1 || job?.needs !== undefined) problems.push(`${file} must hold budget-results alone, needing no other job`);
    for (const [site, value] of [[`${file} workflow`, field(workflow, 'concurrency')], [`${file}:budget-results`, job && field(job, 'concurrency')]]) {
      const concurrency = value === undefined ? undefined : object(value, `${site} concurrency`);
      /** @param {string} sha */
      const group = sha => interpolate(text(concurrency?.group ?? '', `${site} concurrency group`, true), { github: { sha, event_name: 'push', ref: 'refs/heads/main', event: {} } });
      if (!concurrency || concurrency['cancel-in-progress'] !== false || group('a'.repeat(40)) === group('b'.repeat(40))) problems.push(`${site} must give each push to main its own concurrency group that is never cancelled`);
    }
  }
  if (sources.requiredContexts.includes('budget-results')) problems.push('budget-results must not be a required check: no merge waits for the collector');
  for (const [file, workflow] of Object.entries(sources.workflows)) for (const [id, job] of Object.entries(workflow.jobs)) {
    const needs = typeof job.needs === 'string' ? [job.needs] : job.needs ?? [];
    if (needs.includes('budget-results')) problems.push(`${file}:${id} waits for budget-results; no other job may`);
  }
  return problems;
}
