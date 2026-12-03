import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const REMOTE_DIR_DEFAULT = '/home/ec2-user/bps-scanner';
// Load the existing project .env before reading controller configuration.
// This preserves the working BPS launcher behavior when controller.mjs is
// started directly with: node apps/controller/controller.mjs
function loadLocalEnv() {
  const file = path.join(path.resolve(__dirname, '..', '..'), '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([^#=\s]+)\s*=\s*(.*)$/);
    if (!match) continue;
    const name = match[1];
    let value = match[2].trim();
    if ((value.startsWith('\"') && value.endsWith('\"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[name] === undefined) process.env[name] = value;
  }
}
loadLocalEnv();

const PORT = Number(process.env.BPS_CONTROLLER_PORT || 8787);

function strategyMeta(strategy) {
  const key = String(strategy || 'BULL_PUT').toUpperCase();
  if (key === 'BEAR_CALL') {
    return {key: 'BEAR_CALL', file: 'bcs_results.csv', latest: 'latest_bcs_results.csv'};
  }
  return {key: 'BULL_PUT', file: 'bps_results.csv', latest: 'latest_bps_results.csv'};
}

let state = {
  running: false,
  status: 'idle',
  message: 'Ready',
  lines: [],
  startedAt: null,
  finishedAt: null,
  resultFile: null,
  error: null
};

function log(line) {
  const clean = String(line).replace(/\r/g, '');
  if (!clean) return;
  state.lines.push(clean);
  if (state.lines.length > 500) state.lines.shift();
  console.log(clean);
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const {timeoutMs = 0, ...spawnOpts} = opts;
    const p = spawn(cmd, args, {windowsHide: true, ...spawnOpts});
    let out = '';
    let err = '';
    let stdoutBuffer = '';
    let stderrBuffer = '';
    let settled = false;
    const timeout = timeoutMs ? setTimeout(() => {
      p.kill();
      const detail = err.trim() ? ` ${err.trim()}` : '';
      settled = true;
      reject(new Error(`${cmd} timed out after ${timeoutMs / 1000}s.${detail}`));
    }, timeoutMs) : null;

    p.stdout?.on('data', d => {
      const text = d.toString();
      out += text;
      stdoutBuffer += text;
      const parts = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = parts.pop() || '';
      parts.forEach(line => log(line));
    });

    p.stderr?.on('data', d => {
      const text = d.toString();
      err += text;
      stderrBuffer += text;
      const parts = stderrBuffer.split(/\r?\n/);
      stderrBuffer = parts.pop() || '';
      parts.forEach(line => log('[stderr] ' + line));
    });

    p.on('error', error => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      reject(error);
    });
    p.on('close', code => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      if (stdoutBuffer.trim()) log(stdoutBuffer);
      if (stderrBuffer.trim()) log('[stderr] ' + stderrBuffer);
      if (code === 0) resolve({out, err});
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
  });
}

function json(res, obj, code = 200) {
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
}

function body(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    let tooLarge = false;
    const maxBytes = 64 * 1024;
    req.on('data', d => {
      if (tooLarge) return;
      s += d;
      if (Buffer.byteLength(s) > maxBytes) {
        tooLarge = true;
        reject(new Error('Request body exceeds 64 KB.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (tooLarge) return;
      try {
        resolve(s ? JSON.parse(s) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

function formatExpiry(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return value.trim();

  const months = ['Jan','Feb','Mar','Apr','May','Jun',
                  'Jul','Aug','Sep','Oct','Nov','Dec'];
  const [, year, month, day] = match;
  return `${day}-${months[Number(month) - 1] || month}-${year}`;
}

function archiveStamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function archiveExpiry(expiry) {
  return String(expiry || 'NoExpiry').replace(/[^A-Za-z0-9-]/g, '-');
}

function uniqueSuffix() {
  return `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\"'\"'`)}'`;
}

function resolveInstanceId(cfg) {
  const instanceId = String(cfg.instanceId || process.env.BPS_EC2_INSTANCE_ID || '').trim();
  if (!/^i-[0-9a-f]+$/i.test(instanceId)) {
    throw new Error('A valid EC2 instance ID is required (BPS_EC2_INSTANCE_ID or instanceId).');
  }
  return instanceId;
}

function validateScanConfig(cfg) {
  const strategy = strategyMeta(cfg.strategy).key;
  const expiry = String(cfg.expiry || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
    throw new Error('Expiry date must use YYYY-MM-DD format.');
  }

  const expiryDate = new Date(`${expiry}T12:00:00Z`);
  if (Number.isNaN(expiryDate.getTime()) || expiryDate.toISOString().slice(0, 10) !== expiry) {
    throw new Error('Expiry date is invalid.');
  }

  const numeric = {
    minOtm: Number(cfg.minOtm),
    maxOtm: Number(cfg.maxOtm),
    maxWidth: Number(cfg.maxWidth),
    minPL: Number(cfg.minPL),
    maxPL: Number(cfg.maxPL),
    minOI: Number(cfg.minOI),
    minVolume: Number(cfg.minVolume),
    minDelta: Number(cfg.minDelta ?? 0.05),
    maxDelta: Number(cfg.maxDelta ?? 0.10)
  };

  for (const [name, value] of Object.entries(numeric)) {
    if (!Number.isFinite(value)) throw new Error(`${name} must be a finite number.`);
  }
  if (numeric.minOtm < 0 || numeric.maxOtm < numeric.minOtm) {
    throw new Error('OTM range is invalid; use minOtm <= maxOtm and non-negative values.');
  }
  if (numeric.maxWidth < 0) throw new Error('maxWidth must be non-negative.');
  if (numeric.minPL < 0 || numeric.maxPL < numeric.minPL) {
    throw new Error('P:L range is invalid; use minPL <= maxPL and non-negative values.');
  }
  if (numeric.minOI < 0 || numeric.minVolume < 0) {
    throw new Error('Minimum OI and volume must be non-negative.');
  }
  if (numeric.minDelta < 0 || numeric.maxDelta < numeric.minDelta || numeric.maxDelta > 1) {
    throw new Error('Delta range is invalid.');
  }

  const key = String(cfg.keyPath || process.env.BPS_EC2_KEY_PATH || '').trim();
  if (!key) throw new Error('SSH key path is required.');
  if (!fs.existsSync(key)) throw new Error(`SSH key not found: ${key}`);

  const region = String(cfg.region || process.env.BPS_AWS_REGION || '').trim();
  if (region && !/^[a-z]{2}(?:-gov)?-[a-z]+-\d+$/.test(region)) {
    throw new Error('AWS region format is invalid.');
  }

  const remoteDir = String(cfg.remoteDir || process.env.BPS_EC2_REMOTE_DIR || REMOTE_DIR_DEFAULT).trim();
  if (!/^\/[^\\]*$/.test(remoteDir)) throw new Error('Remote folder must be an absolute POSIX path.');
  if (!cfg.sessionToken?.trim()) throw new Error('Fresh Breeze session token is required.');

  return {
    strategy,
    numeric,
    expiry,
    key,
    region,
    remoteDir,
    user: String(cfg.user || process.env.BPS_EC2_USER || 'ec2-user').trim(),
    securityGroupId: String(cfg.securityGroupId || process.env.BPS_EC2_SECURITY_GROUP_ID || '').trim(),
    host: String(cfg.host || process.env.BPS_EC2_HOST || '').trim(),
    instanceId: resolveInstanceId(cfg),
    sessionToken: cfg.sessionToken.trim()
  };
}

function awsCliPath() {
  const candidates = [];

  if (process.env.AWS_CLI_PATH) candidates.push(process.env.AWS_CLI_PATH);
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Amazon', 'AWSCLIV2', 'aws.exe'));
  }
  if (process.env.ProgramFiles) {
    candidates.push(path.join(process.env.ProgramFiles, 'Amazon', 'AWSCLIV2', 'aws.exe'));
  }
  if (process.env['ProgramFiles(x86)']) {
    candidates.push(path.join(process.env['ProgramFiles(x86)'], 'Amazon', 'AWSCLIV2', 'aws.exe'));
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }

  return 'aws';
}


function awsBaseArgs(regionOverride) {
  const args = [];
  const region = regionOverride || process.env.BPS_AWS_REGION;
  if (region?.trim()) args.push('--region', region.trim());
  return args;
}

function sshBaseArgs(key, timeoutSeconds = 12) {
  const args = [
    '-o', `ConnectTimeout=${timeoutSeconds}`,
    '-o', 'ConnectionAttempts=1',
    '-o', 'ServerAliveInterval=5',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'BatchMode=yes'
  ];
  const knownHosts = String(process.env.BPS_SSH_KNOWN_HOSTS || '').trim();
  if (knownHosts) {
    args.push('-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHosts}`);
  } else {
    args.push('-o', 'StrictHostKeyChecking=accept-new');
  }
  args.push('-i', key);
  return args;
}

async function withRetry(operation, attempts, delayMs, description) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        log(`${description} interrupted (${attempt}/${attempts}) — retrying in ${delayMs / 1000}s...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

async function ensureSshAccess(cfg) {
  const aws = awsCliPath();
  const securityGroupId = String(
    cfg.securityGroupId || process.env.BPS_EC2_SECURITY_GROUP_ID || ''
  ).trim();

  if (!securityGroupId) {
    throw new Error(
      'BPS_EC2_SECURITY_GROUP_ID is required to refresh SSH access from the UI.'
    );
  }

  state.status = 'ssh-access';
  state.message = 'Refreshing SSH access';
  log(`Using EC2 security group: ${securityGroupId}`);
  log('Checking current Windows public IP for SSH access...');

  let publicIp = '';
  try {
    const response = await fetch('https://api.ipify.org');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    publicIp = (await response.text()).trim();
  } catch (error) {
    throw new Error(
      `Unable to determine current Windows public IP. ${error.message}`
    );
  }

  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(publicIp)) {
    throw new Error(`Invalid public IP returned by api.ipify.org: ${publicIp}`);
  }

  const cidr = `${publicIp}/32`;
  log(`Current Windows public IP: ${publicIp}`);

  let sgResult;
  try {
    sgResult = await run(aws, [
      ...awsBaseArgs(cfg.region),
      'ec2', 'describe-security-groups',
      '--group-ids', securityGroupId,
      '--query',
      'SecurityGroups[0].IpPermissions[?FromPort==`22` && ToPort==`22` && IpProtocol==`tcp`].IpRanges[].CidrIp',
      '--output', 'text'
    ]);
  } catch (error) {
    throw new Error(
      `Unable to inspect SSH security-group rules. ${error.message}`
    );
  }

  const ranges = String(sgResult.out || '')
    .split(/\s+/)
    .map(x => x.trim())
    .filter(Boolean);

  if (ranges.includes(cidr)) {
    log(`✓ SSH access already allowed for ${cidr}`);
    return;
  }

  log(`SSH access missing for ${cidr} — adding rule to ${securityGroupId}...`);

  try {
    // Use the simple AWS CLI form because it is reliable with Windows
    // native argument parsing.
    await run(aws, [
      ...awsBaseArgs(cfg.region),
      'ec2', 'authorize-security-group-ingress',
      '--group-id', securityGroupId,
      '--protocol', 'tcp',
      '--port', '22',
      '--cidr', cidr
    ]);
  } catch (error) {
    // If another process added the rule between describe and authorize,
    // verify before treating it as a real failure.
    try {
      const verify = await run(aws, [
        ...awsBaseArgs(cfg.region),
        'ec2', 'describe-security-groups',
        '--group-ids', securityGroupId,
        '--query',
        'SecurityGroups[0].IpPermissions[?FromPort==`22` && ToPort==`22` && IpProtocol==`tcp`].IpRanges[].CidrIp',
        '--output', 'text'
      ]);

      const verifiedRanges = String(verify.out || '')
        .split(/\s+/)
        .map(x => x.trim())
        .filter(Boolean);

      if (verifiedRanges.includes(cidr)) {
        log(`✓ SSH access already added for ${cidr}`);
        return;
      }
    } catch {}

    throw new Error(
      `Unable to add SSH access for ${cidr}. ${error.message}`
    );
  }

  log(`✓ SSH access added for ${cidr}`);
}

async function ensureEc2Ready(cfg, onInstanceStarted = () => {}) {
  const instanceId = resolveInstanceId(cfg);
  const startedByThisScan = {value: false};

  const aws = awsCliPath();

  state.status = 'ec2';
  state.message = 'Checking EC2 instance';
  log(`EC2 instance: ${instanceId}`);
  log(`AWS CLI: ${aws}`);

  let result;
  try {
    result = await run(aws, [
      ...awsBaseArgs(cfg.region),
      'ec2', 'describe-instances',
      '--instance-ids', instanceId,
      '--query', 'Reservations[0].Instances[0].State.Name',
      '--output', 'text'
    ]);
  } catch (error) {
    throw new Error(`Unable to query EC2 via AWS CLI. Make sure AWS credentials are configured. ${error.message}`);
  }

  let status = String(result.out || '').trim().split(/\r?\n/).filter(Boolean).pop() || 'unknown';
  log(`EC2 status: ${status}`);

  if (status === 'stopped') {
    state.message = 'Starting EC2 instance';
    log('EC2 is stopped — starting instance...');
    await run(aws, [
      ...awsBaseArgs(cfg.region),
      'ec2', 'start-instances',
      '--instance-ids', instanceId
    ]);
    startedByThisScan.value = true;
    onInstanceStarted(instanceId, startedByThisScan.value);
    log('✓ EC2 start requested');
  } else if (status === 'pending') {
    log('EC2 is already starting — waiting...');
  } else if (status === 'running') {
    log('✓ EC2 is already running — continuing without restart');
  } else if (status === 'stopping') {
    throw new Error('EC2 is stopping. Please wait for it to stop and run the scan again.');
  } else if (status === 'shutting-down') {
    throw new Error('EC2 is shutting down. Please wait and run the scan again.');
  } else if (status === 'terminated') {
    throw new Error('EC2 instance is terminated and cannot be started.');
  } else {
    throw new Error(`EC2 is not ready. Current state: ${status}`);
  }

  if (status !== 'running') {
    state.message = 'Waiting for EC2 to become running';
    log('Waiting for EC2 to reach running state...');
    await run(aws, [
      ...awsBaseArgs(cfg.region),
      'ec2', 'wait', 'instance-running',
      '--instance-ids', instanceId
    ]);
    log('✓ EC2 instance is running');
  }

  const ipResult = await run(aws, [
    ...awsBaseArgs(cfg.region),
    'ec2', 'describe-instances',
    '--instance-ids', instanceId,
    '--query', 'Reservations[0].Instances[0].PublicIpAddress',
    '--output', 'text'
  ]);

  const currentHost = String(ipResult.out || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';

  if (!currentHost || currentHost === 'None' || currentHost === 'null') {
    throw new Error('EC2 is running but has no public IP address.');
  }

  log(`EC2 public IP: ${currentHost}`);
  return currentHost;
}

async function waitForSsh(host, user, key) {
  state.status = 'connecting';
  state.message = 'Waiting for SSH';
  log(`Waiting for SSH on ${host}:22...`);

  const attempts = 18;
  let lastError = null;

  for (let i = 1; i <= attempts; i++) {
    try {
      await run('ssh', [
        ...sshBaseArgs(key, 5),
        `${user}@${host}`,
        'echo BPS_SSH_OK'
      ], {timeoutMs: 10000});

      log('✓ SSH connection');
      return;
    } catch (error) {
      lastError = error;

      if (i < attempts) {
        log(`SSH not ready (${i}/${attempts}) — retrying in 5s...`);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
  }

  throw new Error(
    `EC2 is running but SSH is not reachable after ${attempts * 5} seconds. ${lastError?.message || ''}`
  );
}

async function updateRemoteSessionToken(host, user, key, remoteDir, token) {
  const suffix = uniqueSuffix();
  const tokenFile = path.join(PUBLIC, `.bps_session_token.${suffix}.tmp`);
  const remoteToken = `/tmp/bps_session_token.${suffix}`;

  fs.writeFileSync(tokenFile, token.trim(), {encoding: 'utf8', mode: 0o600});
  fs.chmodSync(tokenFile, 0o600);

  try {
    log('Uploading fresh Breeze session token to EC2...');

    const updateEnvCmd =
      `cd -- ${shellQuote(remoteDir)} && source ${shellQuote(path.posix.join(remoteDir, '.venv/bin/activate'))} && ` +
      `python -c "import pathlib,sys; ` +
      `remote_dir=pathlib.Path(sys.argv[1]); ` +
      `remote_token=pathlib.Path(sys.argv[2]); ` +
      `p=remote_dir/'.env'; ` +
      `t=remote_token.read_text(encoding='utf-8').strip(); ` +
      `lines=p.read_text(encoding='utf-8').splitlines() if p.exists() else []; ` +
      `lines=[x for x in lines if not x.startswith('BREEZE_SESSION_TOKEN=')]; ` +
      `lines.append('BREEZE_SESSION_TOKEN='+t); ` +
      `p.write_text(chr(10).join(lines)+chr(10),encoding='utf-8'); ` +
      `remote_token.unlink(missing_ok=True)" ` +
      `${shellQuote(remoteDir)} ${shellQuote(remoteToken)} && ` +
      `grep -q '^BREEZE_SESSION_TOKEN=' ${shellQuote(path.posix.join(remoteDir, '.env'))}`;

    await withRetry(async () => {
      await run('scp', [
        '-q',
        ...sshBaseArgs(key, 12),
        tokenFile,
        `${user}@${host}:${remoteToken}`
      ], {timeoutMs: 30000});

      await run('ssh', [
        ...sshBaseArgs(key, 12),
        `${user}@${host}`,
        updateEnvCmd
      ], {timeoutMs: 30000});
    }, 2, 3000, 'Session token upload');

    log('✓ Session token updated in EC2 .env');
  } finally {
    try { fs.unlinkSync(tokenFile); } catch {}
    try {
      await run('ssh', [
        ...sshBaseArgs(key, 12),
        `${user}@${host}`,
        `rm -f ${shellQuote(remoteToken)}`
      ], {timeoutMs: 30000});
    } catch {}
  }
}

async function stopEc2(instanceId, regionOverride) {
  const aws = awsCliPath();

  state.status = 'ec2';
  state.message = 'Stopping EC2 instance after successful scan';
  log(`Stopping EC2 instance ${instanceId} after CSV was copied to Windows...`);

  await run(aws, [
    ...awsBaseArgs(regionOverride),
    'ec2', 'stop-instances',
    '--instance-ids', instanceId
  ]);

  log('✓ EC2 stop requested');

  await run(aws, [
    ...awsBaseArgs(regionOverride),
    'ec2', 'wait', 'instance-stopped',
    '--instance-ids', instanceId
  ]);

  log('✓ EC2 instance is stopped after successful scan');
}

async function removeRemoteSessionToken(host, user, key, remoteDir) {
  if (!host) return;
  const cleanupCmd =
    `python3 -c "import pathlib,sys; p=pathlib.Path(sys.argv[1])/'.env'; ` +
    `lines=p.read_text(encoding='utf-8').splitlines() if p.exists() else []; ` +
    `lines=[x for x in lines if not x.startswith('BREEZE_SESSION_TOKEN=')]; ` +
    `p.write_text(chr(10).join(lines)+(chr(10) if lines else ''),encoding='utf-8')" ` +
    `${shellQuote(remoteDir)}`;
  await run('ssh', [
    ...sshBaseArgs(key, 12),
    `${user}@${host}`,
    cleanupCmd
  ], {timeoutMs: 30000});
}

async function performScan(cfg, onInstanceStarted) {
  const meta = strategyMeta(cfg.strategy);
  const validated = validateScanConfig(cfg);
  const user = validated.user;
  const key = validated.key;
  const remoteDir = validated.remoteDir;
  const instanceId = validated.instanceId;

  fs.mkdirSync(PUBLIC, {recursive: true});

  const runtimeConfig = {
    strategy: meta.key,
    min_otm_percent: validated.numeric.minOtm,
    max_otm_percent: validated.numeric.maxOtm,
    max_spread_width: validated.numeric.maxWidth,
    min_profit_to_loss: validated.numeric.minPL,
    max_profit_to_loss: validated.numeric.maxPL,
    min_oi: validated.numeric.minOI,
    min_volume: validated.numeric.minVolume,
    min_delta: validated.numeric.minDelta,
    max_delta: validated.numeric.maxDelta,
    expiry: formatExpiry(validated.expiry)
  };

  const configSuffix = uniqueSuffix();
  const configFile = path.join(PUBLIC, `.runtime_scan_config.${configSuffix}.tmp`);
  fs.writeFileSync(configFile, JSON.stringify(runtimeConfig, null, 2), {encoding: 'utf8', mode: 0o600});
  fs.chmodSync(configFile, 0o600);

  /*
   * COMPLETE SCAN FLOW
   *
   * 1. Check EC2.
   * 2. Start only if stopped; never restart a running instance.
   * 3. Wait for running and resolve its public IP.
   * 4. Wait for SSH.
   * 5. Upload scan_config.json.
   * 6. Upload the fresh UI session token and replace only BREEZE_SESSION_TOKEN.
   * 7. Run the already-installed EC2 scanner.
   * 8. Copy the strategy CSV to Windows.
   * 9. Create/update latest CSV on Windows.
   * 10. Only after all Windows CSV work succeeds, stop EC2.
   */

  try {
  const resolvedCfg = {...cfg, instanceId, region: validated.region};
  const host = await ensureEc2Ready(resolvedCfg, onInstanceStarted);

  // Refresh TCP/22 access for the current Windows public IP before SSH.
  await ensureSshAccess(cfg);

  await waitForSsh(host, user, key);

  log(`Verifying scanner installation in ${remoteDir}...`);
  await run('ssh', [
    ...sshBaseArgs(key, 12),
    `${user}@${host}`,
    `test -f ${shellQuote(path.posix.join(remoteDir, 'scan_universe.py'))} && test -d ${shellQuote(path.posix.join(remoteDir, '.venv'))} && test -f ${shellQuote(path.posix.join(remoteDir, '.venv/bin/activate'))}`
  ], {timeoutMs: 30000});

  state.status = 'uploading';
  state.message = 'Uploading scan configuration';

  const remoteConfig = path.posix.join(remoteDir, 'scan_config.json');
  await withRetry(() => run('scp', [
    '-q',
    ...sshBaseArgs(key, 12),
    configFile,
    `${user}@${host}:${remoteConfig}`
  ], {timeoutMs: 30000}), 2, 3000, 'Scan configuration upload');

  log('✓ Scan configuration uploaded');

  await updateRemoteSessionToken(
    host,
    user,
    key,
    remoteDir,
    validated.sessionToken
  );

  state.status = 'scanning';
  state.message = 'Running scanner';

  await withRetry(() => run('ssh', [
    ...sshBaseArgs(key, 12),
    `${user}@${host}`,
    `cd -- ${shellQuote(remoteDir)} && source ${shellQuote(path.posix.join(remoteDir, '.venv/bin/activate'))} && python scan_universe.py`
  ], {timeoutMs: 20 * 60 * 1000}), 2, 5000, 'Remote scanner execution');

  log('✓ Scanner finished');

  await run('ssh', [
    ...sshBaseArgs(key, 12),
    `${user}@${host}`,
    `test -f ${shellQuote(path.posix.join(remoteDir, meta.file))} && test -s ${shellQuote(path.posix.join(remoteDir, meta.file))}`
  ], {timeoutMs: 30000});

  state.status = 'downloading';
  state.message = 'Copying results to Windows';

  const archiveName =
    `${meta.key}_${archiveExpiry(runtimeConfig.expiry)}_${archiveStamp()}.csv`;

  const archiveTarget = path.join(PUBLIC, archiveName);
  const archiveTemp = path.join(PUBLIC, `.${archiveName}.${uniqueSuffix()}.tmp`);
  const remoteResult = path.posix.join(remoteDir, meta.file);

  try {
    await withRetry(() => run('scp', [
      '-q',
      ...sshBaseArgs(key, 12),
      `${user}@${host}:${remoteResult}`,
      archiveTemp
    ], {timeoutMs: 5 * 60 * 1000}), 2, 5000, 'Result download');
  } catch (error) {
    try { fs.unlinkSync(archiveTemp); } catch {}
    throw error;
  }

  if (!fs.existsSync(archiveTemp) || fs.statSync(archiveTemp).size === 0) {
    throw new Error(`Remote scanner result is missing or empty: ${remoteResult}`);
  }

  fs.renameSync(archiveTemp, archiveTarget);

  state.resultFile = archiveName;
  log(`✓ Archived results copied to ${archiveTarget}`);

  const target = path.join(PUBLIC, meta.latest);
  const latestTemp = path.join(PUBLIC, `.${meta.latest}.${uniqueSuffix()}.tmp`);

  try {
    fs.copyFileSync(archiveTarget, latestTemp);
    try {
      fs.renameSync(latestTemp, target);
    } catch {
      fs.rmSync(target, {force: true});
      fs.renameSync(latestTemp, target);
    }
    log(`✓ Latest results copied to ${target}`);
  } catch (error) {
    try { fs.unlinkSync(latestTemp); } catch {}
    log(`⚠ Latest results not updated: ${error.message}`);
    throw new Error(`Unable to create latest Windows CSV. ${error.message}`);
  }

  state.status = 'complete';
  state.message = 'Scan complete';
  return host;
  } finally {
    try { fs.unlinkSync(configFile); } catch {}
  }
}

async function doScan(cfg) {
  const validated = validateScanConfig(cfg);
  const instanceId = validated.instanceId;
  let startedByThisScan = false;
  let stopError = null;
  let scanError = null;
  let host = null;
  const user = validated.user;
  const key = validated.key;
  const remoteDir = validated.remoteDir;

  try {
    host = await performScan({...cfg, instanceId, region: validated.region}, (_instanceId, started) => {
      startedByThisScan = started;
    });
    state.status = 'complete';
    state.message = 'Scan complete';
  } catch (error) {
    scanError = error;
    state.status = 'error';
    state.message = 'Scan failed';
    state.error = error.message;
  } finally {
    if (host) {
      try {
        await removeRemoteSessionToken(host, user, key, remoteDir);
        log('✓ Remote Breeze session token removed');
      } catch (error) {
        log(`⚠ Unable to remove remote Breeze session token: ${error.message}`);
      }
    }
    if (startedByThisScan) {
      log(`Stopping EC2 instance ${instanceId} started by this scan...`);
      try {
        await stopEc2(instanceId, validated.region);
        log('✓ EC2 shut down after this scan');
      } catch (error) {
        stopError = error;
        log(`✗ EC2 shutdown failed for ${instanceId}: ${error.message}`);
      }
    }
  }

  if (stopError) {
    if (scanError) {
      scanError.message = `${scanError.message} EC2 shutdown also failed: ${stopError.message}`;
    } else {
      scanError = new Error(`Scan completed, but EC2 shutdown failed: ${stopError.message}`);
    }
  }
  if (scanError) throw scanError;
}

function uiConfig() {
  return {
    host: process.env.BPS_EC2_HOST || '',
    user: process.env.BPS_EC2_USER || 'ec2-user',
    keyPath: process.env.BPS_EC2_KEY_PATH || '',
    remoteDir: process.env.BPS_EC2_REMOTE_DIR || REMOTE_DIR_DEFAULT,
    csvPublicDir: PUBLIC,
    instanceId: process.env.BPS_EC2_INSTANCE_ID || '',
    securityGroupId: process.env.BPS_EC2_SECURITY_GROUP_ID || '',
    region: process.env.BPS_AWS_REGION || ''
  };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  if (req.url === '/api/config' && req.method === 'GET') {
    return json(res, uiConfig());
  }

  if (req.url?.startsWith('/api/results/') && req.method === 'GET') {
    const fileName = decodeURIComponent(
      req.url.slice('/api/results/'.length).split('?')[0]
    );

    if (!fileName ||
        path.basename(fileName) !== fileName ||
        !fileName.endsWith('.csv')) {
      return json(res, {error: 'Invalid result file'}, 400);
    }

    const filePath = path.join(PUBLIC, fileName);

    if (!fs.existsSync(filePath)) {
      return json(res, {error: 'Result file not found'}, 404);
    }

    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });

    return fs.createReadStream(filePath).pipe(res);
  }

  if (req.url === '/api/status' && req.method === 'GET') {
    return json(res, state);
  }

  if (req.url === '/api/run' && req.method === 'POST') {
    if (state.running) {
      return json(res, {error: 'A scan is already running.'}, 409);
    }

    let cfg;
    try {
      cfg = await body(req);
    } catch {
      return json(res, {error: 'Invalid JSON'}, 400);
    }
    try {
      validateScanConfig(cfg);
    } catch (error) {
      return json(res, {error: error.message, code: 'VALIDATION_ERROR', retryable: false}, 400);
    }

    state = {
      running: true,
      status: 'starting',
      message: 'Starting scan',
      lines: [],
      startedAt: new Date().toISOString(),
      finishedAt: null,
      resultFile: null,
      error: null
    };

    json(res, {ok: true});

    doScan(cfg)
      .then(() => {
        state.running = false;
        state.finishedAt = new Date().toISOString();
      })
      .catch(e => {
        state.running = false;
        state.status = 'error';
        state.message = 'Scan failed';
        state.error = e.message;
        log('✗ ' + e.message);
        state.finishedAt = new Date().toISOString();
      });

    return;
  }

  if (req.url === '/api/reset' && req.method === 'POST') {
    if (state.running) {
      return json(res, {error: 'Cannot reset while a scan is running.'}, 409);
    }
    state = {
      running: false,
      status: 'idle',
      message: 'Ready',
      lines: [],
      startedAt: null,
      finishedAt: null,
      resultFile: null,
      error: null
    };
    return json(res, {ok: true});
  }

  return json(res, {error: 'Not found'}, 404);
});

server.listen(
  PORT,
  '127.0.0.1',
  () => console.log(`BPS local controller listening on http://127.0.0.1:${PORT}`)
);
