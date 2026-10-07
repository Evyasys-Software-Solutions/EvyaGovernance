/** Shared QA fixtures: a valid plan with two modules, and the standard environment registry. */
const { assignIds } = require('../../scripts/lib/qa-model');

const TYPES = ['Positive', 'Negative', 'Boundary', 'Validation', 'Permission', 'Security'];

function qaCase(overrides = {}) {
  return {
    feature: 'List', scenario: 'Default queue loads', type: 'Positive', role: 'admin', priority: 'P1',
    preconditions: 'Vendors exist', steps: '1. Open /vendors', testData: 'none', expected: 'Rows are listed',
    basis: 'static-rule', source: 'src/vendors/VendorsQueue.tsx:79', mutates: false, endpoint: 'POST /api/vendor/search', ...overrides,
  };
}

function qaModule(name, prefix, overrides = {}) {
  return {
    name, prefix, summary: `${name} module summary`, features: [{ name: 'List', description: 'listing' }],
    cases: TYPES.map((type, i) => qaCase({ type, scenario: `${name} ${type} case`, priority: i === 0 ? 'P0' : 'P2' })), ...overrides,
  };
}

function qaPlan(modules = [qaModule('Vendor', 'VEN')], extra = {}) {
  return assignIds({ project: 'Demo App', scope: { type: 'module', description: 'Vendor module' }, strategy: { objectives: ['Verify vendors'] }, modules, ...extra });
}

const ENVIRONMENTS = [
  { name: 'dev', kind: 'dev', url: 'https://app-dev.example.com', apiUrl: 'https://api-dev.example.com', writeAllowed: true },
  { name: 'prod', kind: 'prod', url: 'https://app.example.com', apiUrl: 'https://api.example.com', writeAllowed: false },
];

module.exports = { qaCase, qaModule, qaPlan, ENVIRONMENTS };
