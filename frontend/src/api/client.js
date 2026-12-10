const BASE = '/api';

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      msg = err.error || msg;
    } catch {
      // ignore json parse failure
    }
    const error = new Error(msg);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

export const api = {
  health: () => request('/health'),
  getState: () => request('/simulation/state'),
  getScenarios: () => request('/simulation/scenarios'),
  controlSim: (payload) =>
    request('/simulation/control', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getDatasetSummary: (classId = 'all', limit = 50) =>
    request(`/dataset/summary?class_id=${encodeURIComponent(classId)}&limit=${limit}`),
  generateDataset: (samplesPerClass = 350, seed = 42) =>
    request('/dataset/generate', {
      method: 'POST',
      body: JSON.stringify({ samples_per_class: samplesPerClass, seed }),
    }),
  getMLMetrics: () => request('/ml/metrics'),
  trainML: (epochs = 35, seed = 42) =>
    request('/ml/train', {
      method: 'POST',
      body: JSON.stringify({ epochs, seed }),
    }),
  getFederatedResults: () => request('/federated/results'),
  runFederated: (rounds = 8, localEpochs = 4, distribution = 'iid', seed = 42) =>
    request('/federated/run', {
      method: 'POST',
      body: JSON.stringify({ rounds, local_epochs: localEpochs, distribution, seed }),
    }),
  getShapExplanation: (modelType = 'random_forest', sampleIndex = '') => {
    const params = new URLSearchParams({ model_type: modelType });
    if (sampleIndex !== '' && sampleIndex !== null && sampleIndex !== undefined) {
      params.set('sample_index', String(sampleIndex));
    }
    return request(`/explain/live?${params.toString()}`);
  },
  // --- v2 backend additions (a v1 backend answers 404; pages handle that) ---
  getHardwareStatus: () => request('/hardware/status'),
  hardwareConnect: (port, baud = 9600) =>
    request('/hardware/connect', { method: 'POST', body: JSON.stringify({ port, baud }) }),
  hardwareDisconnect: () => request('/hardware/disconnect', { method: 'POST', body: '{}' }),
  hardwareTest: (state) => request('/hardware/test', { method: 'POST', body: JSON.stringify({ state }) }),
  hardwareMode: (mode, level) => request('/hardware/mode', { method: 'POST', body: JSON.stringify(level ? { mode, level } : { mode }) }),
  hardwareCommand: (command) => request('/hardware/command', { method: 'POST', body: JSON.stringify({ command }) }),
  getHardwareReadings: (limit = 120) => request(`/hardware/readings?limit=${limit}`),
  getGlobalShap: (modelType = 'random_forest', nRows = 100) =>
    request(`/explain/global?model_type=${encodeURIComponent(modelType)}&n_rows=${nRows}`),
  getSystemInfo: () => request('/system/info'),
};
