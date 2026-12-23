import {useMemo, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  FaBalanceScale,
  FaChartBar,
  FaCheckCircle,
  FaLock,
  FaLockOpen,
  FaShieldAlt,
  FaSlidersH,
  FaTimesCircle,
} from 'react-icons/fa';
import rawData from './calibrationData.json';
import {binomialScore, calibrationLabel, fmtPct, fmtPP, sigmoid} from './math';
import './App.css';

type QuestionType = 'Closed' | 'Open' | 'Overall';
type UnlockedDatasetKey = 'unlocked' | 'slake' | 'vqamed';
type ConfidenceMode = 'sampling' | 'verbalized';

interface ScaleRow {
  type: string;
  model: string;
  acc: number;
  conf: number;
  gap: number;
  ece: number;
  ace: number;
  auroc: number;
}

interface CalMethods {
  uncalibrated: number;
  platt: number;
  isotonic: number;
  histBinning: number;
  hacPlatt: number;
  hacGate: number;
}

interface CalRow {
  type: string;
  model: string;
  sampling: CalMethods;
  verbalized: CalMethods;
}

interface HacParam {
  model: string;
  a: number;
  b: number;
  d: number;
}

interface WorkedItem {
  id: number;
  rawConf: number;
  correct: boolean;
  vase: number;
  platt: number;
  hac: number;
}

const DATASET_COUNTS: Record<'slake' | 'vqamed' | 'vqarad', Record<QuestionType, number>> = {
  slake: {Closed: 355, Open: 706, Overall: 1061},
  vqamed: {Closed: 64, Open: 436, Overall: 500},
  vqarad: {Closed: 251, Open: 200, Overall: 451},
};

const FAMILY_COLORS: Record<string, string> = {
  'Qwen3-VL': '#b42318',
  InternVL3: '#1d4ed8',
  'LLaVA-NeXT': '#4338ca',
};

function shortModelName(name: string): string {
  return name.replace('Qwen3-VL-', 'Q3 ').replace('InternVL3-', 'IV3 ').replace('LLaVA-NeXT-', 'LN ');
}

function getFamily(modelName: string): string {
  const found = rawData.models.find(m => m.name === modelName);
  return found ? found.family : 'Other';
}

function getScaleRows(datasetKey: UnlockedDatasetKey, qType: QuestionType): Array<ScaleRow & {n: number; family: string}> {
  if (datasetKey === 'slake' || datasetKey === 'vqamed') {
    const n = DATASET_COUNTS[datasetKey][qType];
    return (rawData.scaleResults[datasetKey] as ScaleRow[])
      .filter(r => r.type === qType)
      .map(r => ({...r, n, family: getFamily(r.model)}));
  }

  // Weighted average across the two unlocked datasets only (SLAKE-EN + VQA-Med-2019).
  // VQA-RAD is never read here.
  const nSlake = DATASET_COUNTS.slake[qType];
  const nMed = DATASET_COUNTS.vqamed[qType];
  const nTotal = nSlake + nMed;
  const slakeRows = (rawData.scaleResults.slake as ScaleRow[]).filter(r => r.type === qType);
  const medRows = (rawData.scaleResults.vqamed as ScaleRow[]).filter(r => r.type === qType);

  return slakeRows.map(sr => {
    const mr = medRows.find(x => x.model === sr.model)!;
    const acc = (sr.acc * nSlake + mr.acc * nMed) / nTotal;
    const conf = (sr.conf * nSlake + mr.conf * nMed) / nTotal;
    const ece = (sr.ece * nSlake + mr.ece * nMed) / nTotal;
    const ace = (sr.ace * nSlake + mr.ace * nMed) / nTotal;
    const auroc = (sr.auroc * nSlake + mr.auroc * nMed) / nTotal;
    return {
      type: qType,
      model: sr.model,
      acc,
      conf,
      gap: conf - acc,
      ece,
      ace,
      auroc,
      n: nTotal,
      family: getFamily(sr.model),
    };
  });
}

function formatNum(value: number | string | Array<number | string> | undefined, suffix = ''): string {
  if (Array.isArray(value)) return String(value[0] ?? '');
  if (typeof value === 'number') return `${value.toFixed(3)}${suffix}`;
  return `${value ?? ''}${suffix}`;
}

export default function App() {
  // Unlocked exploration controls
  const [datasetKey, setDatasetKey] = useState<UnlockedDatasetKey>('unlocked');
  const [qType, setQType] = useState<QuestionType>('Closed');

  // Binomial score explorer controls
  const [scoreModel, setScoreModel] = useState('Qwen3-VL-8B');
  const [studentGuessP, setStudentGuessP] = useState(0.5);

  // Logistic calibration section controls
  const [calType, setCalType] = useState<'Closed' | 'Open'>('Open');
  const [confMode, setConfMode] = useState<ConfidenceMode>('sampling');
  const [calcModel, setCalcModel] = useState('Qwen3-VL-8B');
  const [rawC, setRawC] = useState(0.95);
  const [vaseH, setVaseH] = useState(1.2);

  // Locked test set (VQA-RAD: 203 images, 451 QA = 22.4% of QA / 25.4% of images)
  const [prediction, setPrediction] = useState<'over' | 'cal' | 'under'>('over');
  const [testOpened, setTestOpened] = useState(false);
  const [radType, setRadType] = useState<QuestionType>('Closed');

  // Unlocked rows
  const unlockedRows = useMemo(() => getScaleRows(datasetKey, qType), [datasetKey, qType]);
  const unlockedOverallAllModels = useMemo(() => getScaleRows('unlocked', qType), [qType]);

  const overCount = unlockedRows.filter(r => calibrationLabel(r.gap) === 'Overconfident').length;
  const meanGapUnlocked =
    unlockedRows.reduce((sum, r) => sum + r.gap, 0) / Math.max(1, unlockedRows.length);
  const meanEceUnlocked =
    unlockedRows.reduce((sum, r) => sum + r.ece, 0) / Math.max(1, unlockedRows.length);

  // Scatter points grouped by model family
  const scatterByFamily = useMemo(() => {
    const groups: Record<string, Array<{model: string; conf: number; acc: number; gap: number}>> = {
      'Qwen3-VL': [],
      InternVL3: [],
      'LLaVA-NeXT': [],
    };
    unlockedRows.forEach(r => {
      if (!groups[r.family]) groups[r.family] = [];
      groups[r.family].push({
        model: r.model,
        conf: Number(r.conf.toFixed(3)),
        acc: Number(r.acc.toFixed(3)),
        gap: Number(r.gap.toFixed(3)),
      });
    });
    return groups;
  }, [unlockedRows]);

  const barData = useMemo(
    () =>
      unlockedRows.map(r => ({
        name: shortModelName(r.model),
        fullName: r.model,
        Accuracy: Number((r.acc * 100).toFixed(1)),
        Confidence: Number((r.conf * 100).toFixed(1)),
      })),
    [unlockedRows],
  );

  // Score check (Bernoulli / Binomial log10 likelihood) on unlocked combined data
  const scoreRow = useMemo(
    () => unlockedOverallAllModels.find(r => r.model === scoreModel) ?? unlockedOverallAllModels[0],
    [unlockedOverallAllModels, scoreModel],
  );
  const correctCount = Math.round(scoreRow.acc * scoreRow.n);
  const wrongCount = scoreRow.n - correctCount;
  const scoreNaive = binomialScore(scoreRow.conf, correctCount, wrongCount);
  const scoreBase = binomialScore(scoreRow.acc, correctCount, wrongCount);
  const scoreGuess = binomialScore(studentGuessP, correctCount, wrongCount);
  const scoreDelta = scoreBase - scoreNaive;

  const scoreCurve = useMemo(
    () =>
      Array.from({length: 19}, (_, i) => {
        const p = (i + 1) / 20;
        return {
          p: p.toFixed(2),
          score: Number(binomialScore(p, correctCount, wrongCount).toFixed(2)),
        };
      }),
    [correctCount, wrongCount],
  );

  // Logistic calibration (Platt + HAC-Platt) chart data (5-fold CV on pooled benchmarks)
  const calEceData = useMemo(() => {
    const rows = (rawData.calibrationECE.pooled as CalRow[]).filter(r => r.type === calType);
    return rows.map(r => ({
      name: shortModelName(r.model),
      fullName: r.model,
      Uncalibrated: Number((r[confMode].uncalibrated * 100).toFixed(1)),
      Platt: Number((r[confMode].platt * 100).toFixed(1)),
      'HAC-Platt': Number((r[confMode].hacPlatt * 100).toFixed(1)),
    }));
  }, [calType, confMode]);

  // Interactive HAC-Platt calculator using real Table 18 parameters
  const activeHacParam = useMemo(() => {
    const list = rawData.hacParams[confMode][calType] as HacParam[];
    return list.find(p => p.model === calcModel) ?? list[0];
  }, [confMode, calType, calcModel]);

  const hacLinearZ = activeHacParam.a * rawC + activeHacParam.b * vaseH + activeHacParam.d;
  const hacProb = sigmoid(hacLinearZ);
  const noHallucProb = sigmoid(activeHacParam.a * rawC + activeHacParam.d);

  // Locked test set calculations (only displayed when testOpened === true)
  const radRows = useMemo(
    () =>
      (rawData.scaleResults.vqarad as ScaleRow[])
        .filter(r => r.type === radType)
        .map(r => ({...r, n: DATASET_COUNTS.vqarad[radType], family: getFamily(r.model)})),
    [radType],
  );

  const radScoreComparison = useMemo(() => {
    const unlockedForType = getScaleRows('unlocked', radType);
    return radRows.map(radRow => {
      const unlockedRow = unlockedForType.find(u => u.model === radRow.model)!;
      const k = Math.round(radRow.acc * radRow.n);
      const w = radRow.n - k;
      const naive = binomialScore(radRow.conf, k, w);
      const base = binomialScore(unlockedRow.acc, k, w);
      return {
        model: radRow.model,
        n: radRow.n,
        k,
        radAcc: radRow.acc,
        radConf: radRow.conf,
        baseP: unlockedRow.acc,
        naiveScore: naive,
        baseScore: base,
        gain: base - naive,
      };
    });
  }, [radRows, radType]);

  const radEceComparison = useMemo(() => {
    if (radType === 'Overall') return [];
    const rows = (rawData.calibrationECE.vqarad as CalRow[]).filter(r => r.type === radType);
    return rows.map(r => ({
      name: shortModelName(r.model),
      Uncalibrated: Number((r.sampling.uncalibrated * 100).toFixed(1)),
      Platt: Number((r.sampling.platt * 100).toFixed(1)),
      'HAC-Platt': Number((r.sampling.hacPlatt * 100).toFixed(1)),
    }));
  }, [radType]);

  const radOverCount = radRows.filter(r => calibrationLabel(r.gap) === 'Overconfident').length;
  const radBaseWins = radScoreComparison.filter(r => r.gain > 0).length;
  const worked = rawData.workedExample as WorkedItem[];
  const plattSorted = useMemo(() => [...worked].sort((a, b) => b.platt - a.platt), [worked]);
  const hacSorted = useMemo(() => [...worked].sort((a, b) => b.hac - a.hac), [worked]);

  const allModels = rawData.models.map(m => m.name);

  return (
    <main className="page">
      {/* 1. Hero & Question */}
      <header className="hero">
        <p className="eyebrow">Stanford Probability for AI · Final Project</p>
        <h1>Are LLMs well-calibrated when reading medical images?</h1>
        <p className="lead">
          When a vision-language AI reads a medical scan (like an X-ray, CT, or MRI) and answers a
          question, does its stated confidence match how often it is actually right?
        </p>

        <div className="safety-note" role="note">
          <FaShieldAlt aria-hidden="true" style={{fontSize: 22, color: '#0f766e', marginTop: 2, flexShrink: 0}} />
          <div>
            <strong>Clinical safety standard:</strong> Calibrated is best. If a model is not
            calibrated, being <strong>underconfident</strong> (admitting uncertainty so a doctor
            double-checks) is safer than being <strong>overconfident</strong> (sounding sure when
            it is wrong).
          </div>
        </div>

        <div className="split-bar-wrap">
          <div className="split-label-row">
            <strong>Data split (2,012 real medical imaging questions · 799 images)</strong>
            <span className="muted">Locked test set ≈ 22% of questions / 25% of images</span>
          </div>
          <div
            className="split-bar"
            role="img"
            aria-label="Dataset split: SLAKE-EN 52.7 percent unlocked, VQA-Med-2019 24.9 percent unlocked, VQA-RAD 22.4 percent locked test set"
          >
            <div className="split-slake" style={{width: '52.7%'}} />
            <div className="split-vqamed" style={{width: '24.9%'}} />
            <div className="split-locked" style={{width: '22.4%'}} />
          </div>
          <div className="split-legend">
            <span className="legend-item">
              <span className="swatch split-slake" aria-hidden="true" />
              SLAKE-EN: 1,061 QA, 96 images (unlocked)
            </span>
            <span className="legend-item">
              <span className="swatch split-vqamed" aria-hidden="true" />
              VQA-Med-2019: 500 QA, 500 images (unlocked)
            </span>
            <span className="legend-item">
              <span className="swatch split-locked" aria-hidden="true" />
              VQA-RAD: 451 QA, 203 images (locked test set)
            </span>
          </div>
        </div>
      </header>

      {/* 2. Three probabilistic models */}
      <section className="card" aria-labelledby="models-heading">
        <h2 id="models-heading">
          <FaBalanceScale aria-hidden="true" style={{color: '#1d4ed8'}} />
          Three probabilistic models (story before numbers)
        </h2>
        <p>
          Before opening any chart, we define three simple stories for how likely a model answer is
          to be correct, using only models from <em>Probability for AI</em>.
        </p>

        <div className="model-grid">
          <article className="model-box">
            <span className="model-tag tag-red">Model 1 · 0 fitted parameters</span>
            <h3>“Trust the LLM”</h3>
            <p className="formula">p = LLM’s stated confidence</p>
            <p>
              Our model adjusts nothing—it treats the LLM’s own confidence (from repeating the
              question 10–20 times and measuring agreement, or asking it for 0–100%) as the true
              chance of being right. The LLMs themselves still have 2B–38B internal parameters.
            </p>
          </article>

          <article className="model-box">
            <span className="model-tag tag-blue">Model 2 · 1 fitted parameter (p)</span>
            <h3>“Base-rate check”</h3>
            <p className="formula">p = accuracy on unlocked data</p>
            <p>
              Ignore the LLM’s self-confidence. Every answer is a Bernoulli coin flip with one
              fixed probability <code>p</code>, learned from the unlocked datasets (SLAKE-EN +
              VQA-Med-2019) and tested later on locked VQA-RAD.
            </p>
          </article>

          <article className="model-box">
            <span className="model-tag tag-indigo">Model 3 · 2 or 3 fitted parameters</span>
            <h3>“Logistic calibration”</h3>
            <p className="formula">σ(a·c + d) or σ(a·c + b·h + d)</p>
            <p>
              A logistic regression takes raw confidence <code>c</code> and rescales it using
              parameters <code>a</code> and <code>d</code> (Platt scaling). Adding a hallucination
              warning <code>h</code> (parameter <code>b</code>) lowers confidence when the answer
              changes under a slight image blur (HAC-Platt).
            </p>
          </article>
        </div>
      </section>

      {/* 3. Unlocked data exploration */}
      <section className="card" aria-labelledby="explore-heading">
        <h2 id="explore-heading">
          <FaChartBar aria-hidden="true" style={{color: '#b42318'}} />
          Step 1: Explore the unlocked data (SLAKE-EN &amp; VQA-Med-2019)
        </h2>
        <p>
          These results cover <strong>8 open-source vision-LLMs</strong> from 2 billion to 38
          billion parameters. We kept <strong>VQA-RAD locked away</strong> while reading this
          section.
        </p>

        <div className="controls">
          <div className="control-group">
            <label htmlFor="dataset-select">Dataset (unlocked only)</label>
            <select
              id="dataset-select"
              value={datasetKey}
              onChange={e => setDatasetKey(e.target.value as UnlockedDatasetKey)}
            >
              <option value="unlocked">Unlocked combined (SLAKE-EN + VQA-Med-2019)</option>
              <option value="slake">SLAKE-EN only (1,061 QA · 96 images)</option>
              <option value="vqamed">VQA-Med-2019 only (500 QA · 500 images)</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="qtype-select">Question type</label>
            <select
              id="qtype-select"
              value={qType}
              onChange={e => setQType(e.target.value as QuestionType)}
            >
              <option value="Closed">Closed-ended (yes / no)</option>
              <option value="Open">Open-ended (free text)</option>
              <option value="Overall">Overall (combined)</option>
            </select>
          </div>
        </div>

        <div className="stat-row">
          <div className="stat">
            <div className="stat-label">Models overconfident</div>
            <div className="stat-value" style={{color: '#b42318'}}>
              {overCount} / {unlockedRows.length}
            </div>
            <div className="stat-sub">0 calibrated · 0 underconfident</div>
          </div>
          <div className="stat">
            <div className="stat-label">Mean gap (conf − acc)</div>
            <div className="stat-value" style={{color: '#b42318'}}>
              {fmtPP(meanGapUnlocked)}
            </div>
            <div className="stat-sub">Positive means overconfident</div>
          </div>
          <div className="stat">
            <div className="stat-label">Average gap (ECE)</div>
            <div className="stat-value">{fmtPct(meanEceUnlocked)}</div>
            <div className="stat-sub">Mean gap across confidence bins</div>
          </div>
          <div className="stat">
            <div className="stat-label">Questions in this view</div>
            <div className="stat-value">{unlockedRows[0]?.n.toLocaleString()}</div>
            <div className="stat-sub">Per model (real test questions)</div>
          </div>
        </div>

        <h3>Mean confidence vs. actual accuracy</h3>
        <p className="muted">
          A calibrated model lands right on the dashed teal diagonal. Above the line is{' '}
          <strong>underconfident</strong> (safer); below the line is <strong>overconfident</strong>{' '}
          (riskier in medicine).
        </p>

        <div
          className="chart-box"
          role="img"
          aria-label={`Scatter plot of mean confidence versus actual accuracy for 8 vision-LLMs on ${datasetKey} ${qType} questions. Every model lies below the calibrated diagonal line, showing overconfidence.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{top: 16, right: 24, bottom: 38, left: 20}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#d5dde5" />
              <XAxis
                type="number"
                dataKey="conf"
                domain={[0, 1]}
                tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
                tick={{fontSize: 16, fill: '#162230'}}
                label={{
                  value: 'Mean stated confidence',
                  position: 'insideBottom',
                  offset: -24,
                  fontSize: 16,
                  fill: '#162230',
                }}
              />
              <YAxis
                type="number"
                dataKey="acc"
                domain={[0, 1]}
                tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
                tick={{fontSize: 16, fill: '#162230'}}
                label={{
                  value: 'Actual accuracy',
                  angle: -90,
                  position: 'insideLeft',
                  offset: -6,
                  fontSize: 16,
                  fill: '#162230',
                }}
              />
              <ZAxis range={[120, 120]} />
              <ReferenceLine
                segment={[
                  {x: 0, y: 0},
                  {x: 1, y: 1},
                ]}
                stroke="#0f766e"
                strokeWidth={2.5}
                strokeDasharray="6 6"
              />
              <Tooltip
                formatter={value => formatNum(value)}
                labelFormatter={(_, payload) => {
                  const first = payload?.[0]?.payload as {model?: string} | undefined;
                  return first?.model ?? '';
                }}
                contentStyle={{fontSize: 16, borderRadius: 8}}
              />
              <Legend wrapperStyle={{fontSize: 16, paddingTop: 12}} />
              {Object.entries(scatterByFamily).map(([family, points]) => (
                <Scatter key={family} name={family} data={points} fill={FAMILY_COLORS[family]} />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <p className="chart-caption">
          Notice that <strong>all 8 dots sit below the dashed diagonal</strong>—meaning every model
          promises higher accuracy than it delivers.
        </p>

        <h3>Does making the LLM bigger fix overconfidence?</h3>
        <div
          className="chart-box"
          role="img"
          aria-label={`Grouped bar chart comparing mean confidence and actual accuracy for all 8 models from 2B to 38B parameters on ${datasetKey} ${qType} questions. Confidence stays much higher than accuracy even for the largest models.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData} margin={{top: 12, right: 20, bottom: 48, left: 16}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#d5dde5" />
              <XAxis
                dataKey="name"
                tick={{fontSize: 16, fill: '#162230'}}
                interval={0}
                angle={-25}
                textAnchor="end"
              />
              <YAxis
                domain={[0, 100]}
                tickFormatter={(v: number) => `${v}%`}
                tick={{fontSize: 16, fill: '#162230'}}
                label={{
                  value: 'Percent (%)',
                  angle: -90,
                  position: 'insideLeft',
                  offset: -2,
                  fontSize: 16,
                  fill: '#162230',
                }}
              />
              <Tooltip
                formatter={value => `${value}%`}
                contentStyle={{fontSize: 16, borderRadius: 8}}
              />
              <Legend verticalAlign="top" wrapperStyle={{fontSize: 16, paddingBottom: 8}} />
              <Bar dataKey="Accuracy" fill="#0f766e" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Confidence" fill="#b42318" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Model</th>
                <th className="num">Accuracy</th>
                <th className="num">Mean conf.</th>
                <th className="num">Gap (conf − acc)</th>
                <th className="num">Average gap (ECE)</th>
                <th>Calibration</th>
              </tr>
            </thead>
            <tbody>
              {unlockedRows.map(row => {
                const label = calibrationLabel(row.gap);
                const badgeClass =
                  label === 'Calibrated'
                    ? 'badge-cal'
                    : label === 'Overconfident'
                      ? 'badge-over'
                      : 'badge-under';
                return (
                  <tr key={row.model}>
                    <td>{row.model}</td>
                    <td className="num">{fmtPct(row.acc)}</td>
                    <td className="num">{fmtPct(row.conf)}</td>
                    <td className="num">{fmtPP(row.gap)}</td>
                    <td className="num">{fmtPct(row.ece)}</td>
                    <td>
                      <span className={`badge ${badgeClass}`}>{label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4. Score Check: Bernoulli / Binomial */}
      <section className="card" aria-labelledby="score-heading">
        <h2 id="score-heading">
          <FaSlidersH aria-hidden="true" style={{color: '#1d4ed8'}} />
          Step 2: Compare Model 1 vs. Model 2 using score (log₁₀ likelihood)
        </h2>
        <p>
          Try the coin-flip likelihood check from the course on the{' '}
          <strong>unlocked combined data</strong> ({scoreRow.n.toLocaleString()} real {qType}{' '}
          questions). Here, {scoreModel} got <strong>{correctCount}</strong> right and{' '}
          <strong>{wrongCount}</strong> wrong.
        </p>

        <div className="controls">
          <div className="control-group">
            <label htmlFor="score-model-select">Choose a model to score</label>
            <select
              id="score-model-select"
              value={scoreModel}
              onChange={e => setScoreModel(e.target.value)}
            >
              {allModels.map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="guess-p-slider">
              Your guess for parameter p: <strong>{fmtPct(studentGuessP, 0)}</strong> (score{' '}
              {scoreGuess.toFixed(1)})
            </label>
            <input
              id="guess-p-slider"
              type="range"
              min={0.05}
              max={0.95}
              step={0.05}
              value={studentGuessP}
              onChange={e => setStudentGuessP(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="stat-row">
          <div className="stat">
            <div className="stat-label">Model 1 (“Trust the LLM”)</div>
            <div className="stat-value" style={{color: '#b42318'}}>
              {scoreNaive.toFixed(1)}
            </div>
            <div className="stat-sub">Uses p = {fmtPct(scoreRow.conf)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Model 2 (“Base-rate”)</div>
            <div className="stat-value" style={{color: '#1d4ed8'}}>
              {scoreBase.toFixed(1)}
            </div>
            <div className="stat-sub">Uses p = {fmtPct(scoreRow.acc)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Score gain (Model 2 − Model 1)</div>
            <div className="stat-value" style={{color: '#0f766e'}}>
              +{scoreDelta.toFixed(1)}
            </div>
            <div className="stat-sub">Higher log₁₀ likelihood is better</div>
          </div>
        </div>

        <div
          className="chart-box"
          role="img"
          aria-label={`Line chart of Binomial log10 likelihood score versus parameter p for ${scoreModel} on ${scoreRow.n} unlocked questions. The peak score occurs at the actual accuracy of ${fmtPct(scoreRow.acc)}, much higher than at the LLM's stated confidence of ${fmtPct(scoreRow.conf)}.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={scoreCurve} margin={{top: 16, right: 24, bottom: 38, left: 20}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#d5dde5" />
              <XAxis
                dataKey="p"
                tick={{fontSize: 16, fill: '#162230'}}
                interval={2}
                label={{
                  value: 'Parameter p (predicted chance of correct)',
                  position: 'insideBottom',
                  offset: -24,
                  fontSize: 16,
                  fill: '#162230',
                }}
              />
              <YAxis
                tick={{fontSize: 16, fill: '#162230'}}
                label={{
                  value: 'Score (log10)',
                  angle: -90,
                  position: 'insideLeft',
                  offset: -6,
                  fontSize: 16,
                  fill: '#162230',
                }}
              />
              <Tooltip contentStyle={{fontSize: 16, borderRadius: 8}} />
              <Line type="monotone" dataKey="score" stroke="#1d4ed8" strokeWidth={3} dot={{r: 4}} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="score-winner">
          On these {scoreRow.n.toLocaleString()} real answers, trusting {scoreModel}’s raw
          confidence ({fmtPct(scoreRow.conf)}) loses to the simple base-rate accuracy (
          {fmtPct(scoreRow.acc)}) by <strong>{scoreDelta.toFixed(1)} score points</strong> on the
          log₁₀ scale.
        </div>
        <p className="chart-caption">
          Note: Because the paper reports group averages rather than individual question rows, this
          score evaluates a Binomial model on the group’s exact count of correct vs. wrong answers.
        </p>
      </section>

      {/* 5. Logistic Regression Calibration (Platt & HAC-Platt) */}
      <section className="card" aria-labelledby="cal-heading">
        <h2 id="cal-heading">
          <FaCheckCircle aria-hidden="true" style={{color: '#4338ca'}} />
          Step 3: Fixing overconfidence with logistic regression (Model 3)
        </h2>
        <p>
          In the paper, the authors ran <strong>5-fold cross-validation</strong> (each held-out test
          fold is exactly <strong>20%</strong> of the data) to test two logistic-regression fixes:
          <strong> Platt scaling</strong> (2 parameters) and <strong>HAC-Platt</strong> (3
          parameters, adding a vision-grounded hallucination warning <code>h</code> called VASE).
        </p>

        <div className="controls">
          <div className="control-group">
            <label htmlFor="cal-type-select">Question type</label>
            <select
              id="cal-type-select"
              value={calType}
              onChange={e => setCalType(e.target.value as 'Closed' | 'Open')}
            >
              <option value="Open">Open-ended (free text)</option>
              <option value="Closed">Closed-ended (yes / no)</option>
            </select>
          </div>
          <div className="control-group">
            <label htmlFor="conf-mode-select">How confidence was asked</label>
            <select
              id="conf-mode-select"
              value={confMode}
              onChange={e => setConfMode(e.target.value as ConfidenceMode)}
            >
              <option value="sampling">Sampling (majority vote of 10–20 tries)</option>
              <option value="verbalized">Verbalized (LLM states 0–100%)</option>
            </select>
          </div>
        </div>

        <h3>Average gap (ECE) before vs. after logistic calibration</h3>
        <div
          className="chart-box"
          role="img"
          aria-label={`Bar chart showing Expected Calibration Error (average gap) before and after Platt scaling and HAC-Platt for all 8 models on pooled ${calType} questions with ${confMode} confidence. Logistic calibration dramatically lowers average gap for every model.`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={calEceData} margin={{top: 12, right: 20, bottom: 48, left: 16}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#d5dde5" />
              <XAxis
                dataKey="name"
                tick={{fontSize: 16, fill: '#162230'}}
                interval={0}
                angle={-25}
                textAnchor="end"
              />
              <YAxis
                tickFormatter={(v: number) => `${v}%`}
                tick={{fontSize: 16, fill: '#162230'}}
                label={{
                  value: 'Average gap (ECE, lower is better)',
                  angle: -90,
                  position: 'insideLeft',
                  offset: -2,
                  fontSize: 16,
                  fill: '#162230',
                }}
              />
              <Tooltip
                formatter={value => `${value}%`}
                contentStyle={{fontSize: 16, borderRadius: 8}}
              />
              <Legend verticalAlign="top" wrapperStyle={{fontSize: 16, paddingBottom: 8}} />
              <Bar dataKey="Uncalibrated" fill="#b42318" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Platt" fill="#0f766e" radius={[4, 4, 0, 0]} />
              <Bar dataKey="HAC-Platt" fill="#4338ca" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <h3>Try the real fitted HAC-Platt logistic model</h3>
        <p className="muted">
          The sliders below plug into the paper’s <strong>published learned parameters</strong>{' '}
          (Table 18) for <code>σ(a·c + b·h + d)</code>. Higher VASE score <code>h</code> means the
          AI’s answer shifted more when the image was lightly perturbed—a sign it may be guessing or
          hallucinating.
        </p>

        <div className="calc-grid">
          <div>
            <div className="control-group" style={{marginBottom: 14}}>
              <label htmlFor="calc-model-select">Model parameters (Table 18)</label>
              <select
                id="calc-model-select"
                value={calcModel}
                onChange={e => setCalcModel(e.target.value)}
              >
                {allModels.map(name => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="control-group" style={{marginBottom: 14}}>
              <label htmlFor="raw-c-slider">
                Raw LLM confidence <code>c</code>: <strong>{fmtPct(rawC, 0)}</strong>
              </label>
              <input
                id="raw-c-slider"
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={rawC}
                onChange={e => setRawC(Number(e.target.value))}
              />
            </div>

            <div className="control-group">
              <label htmlFor="vase-h-slider">
                Hallucination warning <code>h</code> (VASE): <strong>{vaseH.toFixed(1)}</strong>
              </label>
              <input
                id="vase-h-slider"
                type="range"
                min={0}
                max={3}
                step={0.1}
                value={vaseH}
                onChange={e => setVaseH(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="model-box" style={{background: '#ffffff'}}>
            <p style={{marginBottom: 6}}>
              <strong>Formula for {calcModel} ({calType}, {confMode}):</strong>
            </p>
            <p className="formula">
              σ({activeHacParam.a.toFixed(2)}·{rawC.toFixed(2)} + ({activeHacParam.b.toFixed(2)})·
              {vaseH.toFixed(1)} + ({activeHacParam.d.toFixed(2)}))
            </p>
            <div className="stat-row" style={{marginTop: 10, marginBottom: 6}}>
              <div className="stat" style={{padding: 12}}>
                <div className="stat-label">Raw confidence</div>
                <div className="stat-value" style={{color: '#b42318'}}>
                  {fmtPct(rawC)}
                </div>
              </div>
              <div className="stat" style={{padding: 12}}>
                <div className="stat-label">If h = 0 (grounded)</div>
                <div className="stat-value" style={{color: '#0f766e'}}>
                  {fmtPct(noHallucProb)}
                </div>
              </div>
              <div className="stat" style={{padding: 12}}>
                <div className="stat-label">Calibrated HAC prob.</div>
                <div className="stat-value" style={{color: '#4338ca'}}>
                  {fmtPct(hacProb)}
                </div>
              </div>
            </div>
            <p className="muted" style={{marginBottom: 0, fontSize: 16}}>
              Notice parameter <code>b = {activeHacParam.b.toFixed(2)}</code> is negative—just like
              all <strong>32 out of 32</strong> published rows in Table 18.
            </p>
          </div>
        </div>
      </section>

      {/* 6. Locked Test Set: VQA-RAD */}
      {!testOpened ? (
        <section className="card card-locked" aria-labelledby="locked-heading">
          <h2 id="locked-heading">
            <FaLock aria-hidden="true" style={{color: '#9a3412'}} />
            Locked test set: VQA-RAD (203 images · 451 questions)
          </h2>
          <p>
            To follow the course rule, we locked <strong>VQA-RAD</strong> away—it is the closest
            single dataset to your <strong>20%</strong> test-set choice (22.4% of questions, 25.4% of
            images). None of the unlocked charts above read VQA-RAD.
          </p>

          <fieldset className="predict-box" style={{borderColor: '#cbd5e1'}}>
            <legend style={{fontWeight: 700, fontSize: 17, padding: '0 6px'}}>
              Before unlocking once: what do you predict on VQA-RAD?
            </legend>
            <label className="radio-row">
              <input
                type="radio"
                name="pred"
                checked={prediction === 'over'}
                onChange={() => setPrediction('over')}
              />
              Models will still be overconfident, and Model 2 (base-rate) will beat Model 1 in score.
            </label>
            <label className="radio-row">
              <input
                type="radio"
                name="pred"
                checked={prediction === 'cal'}
                onChange={() => setPrediction('cal')}
              />
              Models will be mostly calibrated on these clinician radiology questions.
            </label>
            <label className="radio-row">
              <input
                type="radio"
                name="pred"
                checked={prediction === 'under'}
                onChange={() => setPrediction('under')}
              />
              Models will be underconfident (safer for doctors).
            </label>
          </fieldset>

          <button type="button" className="btn btn-primary" onClick={() => setTestOpened(true)}>
            <FaLockOpen aria-hidden="true" />
            Open locked test set (once)
          </button>
        </section>
      ) : (
        <section className="card card-unlocked" aria-labelledby="unlocked-heading">
          <h2 id="unlocked-heading">
            <FaLockOpen aria-hidden="true" style={{color: '#0f766e'}} />
            Locked test set opened: VQA-RAD (203 images · 451 questions)
          </h2>

          <div className={prediction === 'over' ? 'score-winner' : 'warning-box'}>
            <strong>Your prediction check:</strong> You predicted{' '}
            <em>
              {prediction === 'over'
                ? 'overconfident (and base-rate wins)'
                : prediction === 'cal'
                  ? 'mostly calibrated'
                  : 'underconfident'}
            </em>
            . On unseen VQA-RAD ({radType} questions),{' '}
            <strong>
              {radOverCount} out of {radRows.length}
            </strong>{' '}
            models were still <strong>overconfident</strong>, and Model 2 (fitted only on SLAKE-EN +
            VQA-Med-2019) beat Model 1’s score on{' '}
            <strong>
              {radBaseWins} out of {radScoreComparison.length}
            </strong>{' '}
            models.
          </div>

          <div className="controls">
            <div className="control-group">
              <label htmlFor="rad-type-select">VQA-RAD question type</label>
              <select
                id="rad-type-select"
                value={radType}
                onChange={e => setRadType(e.target.value as QuestionType)}
              >
                <option value="Closed">Closed-ended yes/no (251 QA)</option>
                <option value="Open">Open-ended free text (200 QA)</option>
                <option value="Overall">Overall (451 QA)</option>
              </select>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Model</th>
                  <th className="num">VQA-RAD Acc.</th>
                  <th className="num">VQA-RAD Conf.</th>
                  <th className="num">Gap</th>
                  <th className="num">Model 1 score</th>
                  <th className="num">Model 2 score</th>
                  <th className="num">Score gain</th>
                </tr>
              </thead>
              <tbody>
                {radScoreComparison.map(r => (
                  <tr key={r.model}>
                    <td>{r.model}</td>
                    <td className="num">{fmtPct(r.radAcc)}</td>
                    <td className="num">{fmtPct(r.radConf)}</td>
                    <td className="num">{fmtPP(r.radConf - r.radAcc)}</td>
                    <td className="num">{r.naiveScore.toFixed(1)}</td>
                    <td className="num">{r.baseScore.toFixed(1)}</td>
                    <td className="num" style={{color: r.gain > 0 ? '#0f766e' : '#b42318', fontWeight: 700}}>
                      {r.gain >= 0 ? '+' : ''}
                      {r.gain.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="chart-caption">
            Model 2 uses only the accuracy parameter <code>p</code> learned from unlocked SLAKE-EN +
            VQA-Med-2019—never peeking at VQA-RAD.
          </p>

          {radType !== 'Overall' && (
            <>
              <h3>VQA-RAD average gap (ECE) before vs. after calibration</h3>
              <div
                className="chart-box"
                role="img"
                aria-label={`Grouped bar chart of VQA-RAD Expected Calibration Error for ${radType} questions before and after Platt scaling and HAC-Platt.`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={radEceComparison} margin={{top: 12, right: 20, bottom: 48, left: 16}}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#d5dde5" />
                    <XAxis
                      dataKey="name"
                      tick={{fontSize: 16, fill: '#162230'}}
                      interval={0}
                      angle={-25}
                      textAnchor="end"
                    />
                    <YAxis
                      tickFormatter={(v: number) => `${v}%`}
                      tick={{fontSize: 16, fill: '#162230'}}
                    />
                    <Tooltip
                      formatter={value => `${value}%`}
                      contentStyle={{fontSize: 16, borderRadius: 8}}
                    />
                    <Legend verticalAlign="top" wrapperStyle={{fontSize: 16, paddingBottom: 8}} />
                    <Bar dataKey="Uncalibrated" fill="#b42318" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Platt" fill="#0f766e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="HAC-Platt" fill="#4338ca" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          )}

          <h3>Real worked example on VQA-RAD (8 InternVL3-8B answers)</h3>
          <p className="muted">
            From the paper’s companion page (open-ended, verbalized confidence). Notice why simple
            Platt scaling shrinks every number but keeps the <strong>exact same order</strong>,
            leaving the wrong 95% answer above a careful right answer. Adding the hallucination
            score <code>h</code> (VASE) moves grounded right answers upward.
          </p>
          <div className="example-cols">
            <div className="example-panel">
              <h4>After Platt scaling (AUROC = 0.614)</h4>
              {plattSorted.map((item, idx) => (
                <div key={item.id}>
                  {idx === 3 && <div className="example-threshold">optimal threshold</div>}
                  <div className="example-row">
                    <span>
                      {item.correct ? (
                        <FaCheckCircle aria-label="Correct" style={{color: '#0f766e', marginRight: 6}} />
                      ) : (
                        <FaTimesCircle aria-label="Wrong" style={{color: '#b42318', marginRight: 6}} />
                      )}
                      {item.correct ? 'Right' : 'Wrong'} (was {fmtPct(item.rawConf, 0)})
                    </span>
                    <strong>{item.platt.toFixed(2)}</strong>
                  </div>
                </div>
              ))}
            </div>

            <div className="example-panel">
              <h4>After HAC-Platt with VASE h (AUROC = 0.734)</h4>
              {hacSorted.map((item, idx) => (
                <div key={item.id}>
                  {idx === 3 && <div className="example-threshold">optimal threshold</div>}
                  <div className="example-row">
                    <span>
                      {item.correct ? (
                        <FaCheckCircle aria-label="Correct" style={{color: '#0f766e', marginRight: 6}} />
                      ) : (
                        <FaTimesCircle aria-label="Wrong" style={{color: '#b42318', marginRight: 6}} />
                      )}
                      {item.correct ? 'Right' : 'Wrong'} (VASE {item.vase.toFixed(1)})
                    </span>
                    <strong>{item.hac.toFixed(2)}</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 7. What it means & honest limits */}
      <section className="card" aria-labelledby="meaning-heading">
        <h2 id="meaning-heading">What these results mean</h2>
        <ul className="takeaway-list">
          <li>
            <strong>Raw LLMs fail your safety rule on medical images.</strong> Across all 8 models
            and all 3 datasets, every single result is <strong>overconfident</strong>—not calibrated,
            and not underconfident. Even 32B and 38B models show gaps of 20 to 46 percentage points.
          </li>
          <li>
            <strong>Harder questions make the problem worse.</strong> Open-ended diagnostic
            questions have much larger overconfidence gaps than simple yes/no questions.
          </li>
          <li>
            <strong>Logistic calibration helps a lot—but shouldn’t replace a doctor.</strong>{' '}
            Two-parameter Platt scaling slashes the average gap (ECE), and adding a hallucination
            warning <code>h</code> (HAC-Platt) also helps put truly grounded answers above
            confidently wrong ones.
          </li>
          <li>
            <strong>Honest limits:</strong> This project uses published <em>aggregate tables</em>{' '}
            from Byun et al. (2026) rather than individual image-by-image rows, so our 20% test-set
            rule was approximated by locking VQA-RAD (22.4% of questions, 25.4% of images). The
            underlying benchmarks cover general medical radiology VQA (X-ray, CT, MRI), not
            mammograms specifically. These results show why real-world mammogram and X-ray AI must be
            calibrated and checked by clinicians before trusting its confidence.
          </li>
        </ul>
      </section>

      <footer className="footer">
        <p style={{marginBottom: 6}}>
          <strong>Data:</strong> Published aggregate calibration tables and 8-answer worked example
          from Byun, J. Y., Park, Y.-J., Corbeil, J.-P., &amp; Ben Abacha, A. (2026),{' '}
          <em>Overconfidence and Calibration in Medical VQA</em> (COLM 2026 accepted,{' '}
          <a href="https://arxiv.org/abs/2604.02543">arXiv:2604.02543v2</a>, arXiv non-exclusive
          distribution license) and its companion{' '}
          <a href="https://jiyoungbyun.github.io/vlm-hac/">project page</a>. Companion code:{' '}
          <a href="https://github.com/JiyoungByun/medvlm">JiyoungByun/medvlm</a> (MIT License).
        </p>
        <p style={{marginBottom: 0}}>
          Underlying medical VQA benchmarks:{' '}
          <a href="https://huggingface.co/datasets/flaviagiammarino/vqa-rad">VQA-RAD</a> (CC0 1.0),{' '}
          <a href="https://huggingface.co/datasets/BoKelvin/SLAKE">SLAKE-EN</a>, and{' '}
          <a href="https://github.com/abachaa/VQA-Med-2019">VQA-Med-2019</a>.
        </p>
      </footer>
    </main>
  );
}
