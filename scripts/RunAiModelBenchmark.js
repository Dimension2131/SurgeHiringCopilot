'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { CreateGeminiClient } = require('../src/ai/GeminiClient');
const { TaskModelPreferences } = require('../src/ai/GeminiModelSelector');
const { OutcomeKinds } = require('../src/config/OutcomeMessageRules');
const { ScrubSecrets } = require('../src/ai/GeminiErrorClassifier');

const DefaultGeminiModels = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'];
const DefaultTasks = ['assessment', 'question-pack', 'skills'];
const AvailableTasks = new Set(['assessment', 'question-pack', 'skills', 'advert', 'rubric', 'outcome']);

const SyntheticCv = [
  'Professional summary: Data analyst with experience preparing monthly sales reports.',
  'Experience: Used SQL to combine sales tables, check duplicate records and prepare monthly reporting.',
  'Skills: SQL, Excel, dashboard reporting.',
].join('\n');
const SyntheticRubric = [{ id: 1, name: 'SQL querying', category: 'MUST_HAVE', weight: 5, assessmentScope: 'CV' }];
const SyntheticGaps = [{ id: 1, skillName: 'SQL query optimisation', category: 'MUST_HAVE', judgement: 'PARTIAL', evidenceQuote: 'Used SQL to combine sales tables and prepare monthly reporting.' }];
const SyntheticJobDescription = [
  'Data Analyst', '', 'Essential skills:', '- SQL querying and joins', '- Excel data analysis', '',
  'Nice to have:', '- Power BI dashboards', '', 'Responsibilities:',
  '- Prepare and validate monthly management reports', '- Analyse sales data and explain trends',
].join('\n');

function ParseArguments(args) {
  const options = { live: false, model: '', tasks: DefaultTasks, repeats: 1, allModels: false, output: '' };
  for (const argument of args) {
    if (argument === '--live') options.live = true;
    else if (argument === '--all-models') options.allModels = true;
    else if (argument.startsWith('--model=')) options.model = argument.slice(8).trim();
    else if (argument.startsWith('--tasks=')) options.tasks = argument.slice(8).split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
    else if (argument.startsWith('--repeats=')) options.repeats = Number(argument.slice(10));
    else if (argument.startsWith('--output=')) options.output = argument.slice(9).trim();
    else if (argument === '--help' || argument === '-h') options.help = true;
    else throw new Error('Unknown benchmark option: ' + argument);
  }
  if (!Number.isInteger(options.repeats) || options.repeats < 1 || options.repeats > 2) throw new Error('--repeats must be 1 or 2 to protect the configured quota.');
  if (!options.tasks.length || options.tasks.some((task) => !AvailableTasks.has(task))) {
    throw new Error('--tasks must be a comma-separated list of: ' + [...AvailableTasks].join(', ') + '.');
  }
  return options;
}

function PrintHelp() {
  process.stdout.write([
    'Surge Gemini model benchmark (synthetic data only)', '',
    'Dry run (no API calls):', '  npm run benchmark:ai', '',
    'Run the first preferred model per task:', '  npm run benchmark:ai -- --live', '',
    'Run more task types:', '  npm run benchmark:ai -- --live --tasks=assessment,question-pack,skills,advert,rubric,outcome', '',
    'Test every configured model (consumes more quota):', '  npm run benchmark:ai -- --live --all-models --tasks=assessment,question-pack', '',
    'Select one model:', '  npm run benchmark:ai -- --live --model=gemini-3.8-flash --tasks=question-pack --repeats=1', '',
    'Live requests are never made unless --live is supplied. All fixtures are synthetic.',
  ].join('\n') + '\n');
}

function GetModelsForTask(configuredModels, task) {
  const preferred = TaskModelPreferences[task.toUpperCase()] || [];
  return [...new Set([...preferred, ...configuredModels])].filter((model) => configuredModels.includes(model));
}

function BuildClientConfig(model) {
  return {
    aiMode: 'live',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiApiKey2: process.env.GEMINI_API_KEY_2 || '',
    geminiModels: [model],
    geminiTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS) || 30000,
    geminiMaxModelAttempts: 1,
    geminiPacingMs: { [model]: 5000, default: 5000 },
    aiTaskTimeoutMs: Math.max(10000, Number(process.env.AI_TASK_TIMEOUT_MS) || 120000),
  };
}

function BuildTaskCall(client, task) {
  if (task === 'assessment') return () => client.AssessApplication(SyntheticCv, SyntheticRubric);
  if (task === 'question-pack') return () => client.DraftQuestionPack({ jobTitle: 'Data Analyst', level: 'Junior', gaps: SyntheticGaps });
  if (task === 'skills') return () => client.GenerateSkills(SyntheticJobDescription, 'Data Analyst');
  if (task === 'advert') return () => client.GenerateAdvert({
    jobTitle: 'Data Analyst', seniority: 'JUNIOR', location: 'Colombo', workArrangement: 'HYBRID', positions: 1,
    jobDescription: SyntheticJobDescription,
    skills: [
      { name: 'SQL querying and joins', category: 'MUST_HAVE' },
      { name: 'Excel data analysis', category: 'MUST_HAVE' },
      { name: 'Power BI dashboards', category: 'NICE_TO_HAVE' },
    ],
  });
  if (task === 'rubric') return () => client.DraftRubricDescriptions({
    jobTitle: 'Data Analyst', level: 'JUNIOR', rows: [{ id: 1, name: 'SQL querying', category: 'MUST_HAVE', criteriaSet: 'SKILLS' }],
  });
  return () => client.DraftOutcomeMessage({ outcome: OutcomeKinds.NO_HIRE, jobTitle: 'Data Analyst' });
}

function EvaluateQuality(task, result) {
  if (task === 'assessment') return Boolean(result && result.profile && Array.isArray(result.judgements) && result.judgements.length === SyntheticRubric.length);
  if (task === 'question-pack') return Array.isArray(result) && result.length === SyntheticGaps.length && result.every((item) => item.question && item.goodAnswer);
  if (task === 'skills') return Array.isArray(result) && result.length > 0 && result.every((item) => item.name && ['MUST_HAVE', 'NICE_TO_HAVE'].includes(item.category));
  if (task === 'advert') return typeof result === 'string' && result.length >= 100;
  if (task === 'rubric') return Array.isArray(result) && result.length > 0 && result.some((item) => Array.isArray(item.descriptions) && item.descriptions.length === 5);
  return Boolean(result && result.subject && result.body && result.body.length >= 40);
}

function SummariseOutput(task, result) {
  if (task === 'assessment') return { criteriaJudged: result.judgements.length };
  if (task === 'question-pack') return { questionCount: result.length };
  if (task === 'skills') return { skillCount: result.length };
  if (task === 'advert') return { characterCount: result.length };
  if (task === 'rubric') return { rowsReturned: result.length };
  return { subjectCharacters: result.subject.length, bodyCharacters: result.body.length };
}

async function Run() {
  const options = ParseArguments(process.argv.slice(2));
  if (options.help) { PrintHelp(); return; }
  const configuredModels = (process.env.GEMINI_MODELS || DefaultGeminiModels.join(',')).split(',').map((item) => item.trim()).filter(Boolean);
  if (!options.live) {
    process.stdout.write('DRY RUN: no provider requests will be sent.\n');
    process.stdout.write('Provider: Gemini\nTasks: ' + options.tasks.join(', ') + '\n');
    process.stdout.write('Add --live to run synthetic benchmark requests.\n');
    return;
  }
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is missing.');
  const results = [];
  for (const task of options.tasks) {
    const taskModels = GetModelsForTask(configuredModels, task);
    const models = options.model ? taskModels.filter((model) => model === options.model)
      : options.allModels ? taskModels : taskModels.slice(0, 1);
    if (!models.length) {
      results.push({ provider: 'gemini', task, model: options.model || null, status: 'SKIPPED', reason: 'No matching configured model.' });
      continue;
    }
    for (const model of models) {
      const client = CreateGeminiClient(BuildClientConfig(model));
      const call = BuildTaskCall(client, task);
      for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
        const startedAt = Date.now();
        const record = { provider: 'gemini', model, task, repeat, status: 'FAILED', latencyMs: null, qualityChecksPassed: false };
        try {
          const result = await call();
          record.latencyMs = Date.now() - startedAt;
          record.qualityChecksPassed = EvaluateQuality(task, result);
          record.status = record.qualityChecksPassed ? 'PASSED' : 'QUALITY_CHECK_FAILED';
          record.outputSummary = SummariseOutput(task, result);
        } catch (error) {
          record.latencyMs = Date.now() - startedAt;
          record.errorCode = error && error.errorCategory ? error.errorCategory : (error && error.status ? 'HTTP_' + error.status : 'GENERATION_FAILED');
          record.errorMessage = ScrubSecrets(String(error && error.message || 'Unknown generation error.'), process.env.GEMINI_API_KEY).replace(/[\r\n\t]+/g, ' ').slice(0, 220);
        }
        results.push(record);
        process.stdout.write('[' + record.status + '] Gemini / ' + model + ' / ' + task + ' / ' + record.latencyMs + 'ms' + (record.errorCode ? ' / ' + record.errorCode : '') + '\n');
      }
    }
  }
  const passed = results.filter((item) => item.status === 'PASSED').length;
  const failed = results.filter((item) => item.status === 'FAILED' || item.status === 'QUALITY_CHECK_FAILED').length;
  const skipped = results.filter((item) => item.status === 'SKIPPED').length;
  const outputPath = options.output ? path.resolve(process.cwd(), options.output)
    : path.resolve(process.cwd(), 'artifacts', 'gemini-model-benchmark-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify({
    benchmarkVersion: 2, generatedAt: new Date().toISOString(), dataClassification: 'SYNTHETIC_ONLY',
    options: { provider: 'gemini', tasks: options.tasks, repeats: options.repeats, allModels: options.allModels },
    totals: { passed, failed, skipped, executed: passed + failed }, results,
  }, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  process.stdout.write('\nBenchmark complete: ' + passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped.\n');
  process.stdout.write('Report: ' + path.relative(process.cwd(), outputPath) + '\n');
  if (failed > 0) process.exitCode = 1;
}

Run().catch((error) => {
  process.stderr.write('Gemini benchmark could not run: ' + String(error && error.message || error) + '\n');
  process.exitCode = 1;
});
