/**
 * Email notification integration for Evyasys.
 *
 * Sends HTML emails via SMTP (nodemailer).
 * Non-sensitive config (smtp_host, smtp_port, from, to) lives in project.yaml.
 * Sensitive credentials (smtp_user, smtp_password) are encrypted in ~/.evyasys/credentials.
 */
const path = require('path');
const fs   = require('fs');
const { ensurePackage } = require('../lib/ensure-package');

function getMailer(cfg, log) {
  const nodemailer = ensurePackage('nodemailer', log);
  return nodemailer.createTransport({
    host:   cfg.email.smtpHost,
    port:   Number(cfg.email.smtpPort) || 587,
    secure: (Number(cfg.email.smtpPort) || 587) === 465,
    auth: {
      user: cfg.email.smtpUser,
      pass: cfg.email.smtpPassword,
    },
  });
}

const EVENT_META = {
  'story-created':         { emoji: '📋', title: 'Story Created'          },
  'epics-created':         { emoji: '📂', title: 'Epics Overview'         },
  'stories-batch-created': { emoji: '📋', title: 'Stories Created'        },
  'subtasks-created':      { emoji: '📝', title: 'Subtasks Created'       },
  'subtasks-batch-created':{ emoji: '📝', title: 'Subtasks Created'       },
  'design-final':          { emoji: '🎨', title: 'Design Final'           },
  'dev-kickoff':           { emoji: '🚀', title: 'Dev Started'            },
  'review-passed':         { emoji: '✅', title: 'Code Review Passed'     },
  'review-no-go':          { emoji: '🚫', title: 'Code Review NO-GO'      },
  'dev-finished':          { emoji: '🏁', title: 'Dev Finished'           },
  'qa-started':            { emoji: '🔍', title: 'QA Started'             },
  'qa-finished':           { emoji: '🎉', title: 'QA Finished'            },
  'bug-found':             { emoji: '🐛', title: 'Bugs Found in QA'       },
  'release-generated':     { emoji: '📄', title: 'Release Notes Generated'},
  'pr-raised':             { emoji: '🔀', title: 'Pull Request Ready'     },
  'pr-blocked':            { emoji: '🛑', title: 'No Pull Request Yet'    },
  'pr-reviewed':           { emoji: '🔎', title: 'Pull Request Reviewed'  },
};

const TH = 'padding:6px 10px;text-align:left;background:#f0f0f0;font-size:12px';
const TD = 'padding:6px 10px;border-bottom:1px solid #f5f5f5;font-size:13px';

function wrapEmail(meta, bodyHtml) {
  return `<!DOCTYPE html>
<html>
<body style="font-family:Arial,sans-serif;margin:0;padding:20px;background:#f5f5f5">
  <div style="max-width:620px;margin:auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,.12)">
    <div style="background:#0078d4;padding:16px 20px">
      <span style="font-size:22px">${meta.emoji}</span>
      <span style="color:#fff;font-size:18px;font-weight:600;margin-left:8px">${meta.title}</span>
    </div>
    <div style="padding:20px">${bodyHtml}
      <hr style="margin:16px 0;border:none;border-top:1px solid #eee">
      <p style="margin:0;font-size:12px;color:#999">Sent by Evyasys · <a href="https://github.com/Evyasys-Software-Solutions/EvyaGovernance" style="color:#0078d4;text-decoration:none">EvyaGovernance</a></p>
    </div>
  </div>
</body>
</html>`;
}

function buildEpicsHtml(meta, epics) {
  const rows = epics.map(e => `
    <tr>
      <td style="${TD}">${escapeHtml(e.epicId)}</td>
      <td style="${TD}">${escapeHtml(e.title)}</td>
      <td style="${TD}">${e.status === 'New' ? '🆕 New' : '✓ Existing'}</td>
      <td style="${TD}">${e.pmId ? '#' + escapeHtml(e.pmId) : '—'}</td>
    </tr>`).join('');
  const tableHtml = `
    <table style="border-collapse:collapse;width:100%">
      <thead><tr><th style="${TH}">Epic</th><th style="${TH}">Title</th><th style="${TH}">Status</th><th style="${TH}">PM ID</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  return wrapEmail(meta, tableHtml);
}

function buildStoriesBatchHtml(meta, stories, projectName) {
  const header   = projectName ? `<p style="margin:0 0 12px;font-size:15px">Project: <strong>${escapeHtml(projectName)}</strong></p>` : '';
  const rows = stories.map(s => {
    const icon = s.status === 'synced' ? '✅' : s.status === 'sync-failed' ? '⚠️' : '💾';
    return `
    <tr>
      <td style="${TD}">${escapeHtml(s.storyId)}</td>
      <td style="${TD}">${escapeHtml(s.title)}</td>
      <td style="${TD}">${escapeHtml(s.epicId || '—')}</td>
      <td style="${TD};text-align:center">${escapeHtml(s.points || '?')}</td>
      <td style="${TD}">${s.pmId ? '#' + escapeHtml(s.pmId) : '—'}</td>
      <td style="${TD};text-align:center">${icon}</td>
    </tr>`;
  }).join('');
  const tableHtml = `${header}
    <table style="border-collapse:collapse;width:100%">
      <thead><tr>
        <th style="${TH}">Story ID</th><th style="${TH}">Title</th><th style="${TH}">Epic</th>
        <th style="${TH};text-align:center">SP</th><th style="${TH}">PM ID</th><th style="${TH};text-align:center">Status</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  return wrapEmail(meta, tableHtml);
}

function buildSubtasksBatchHtml(meta, stories, sharedTasks, crossStoryFlags, projectName) {
  const totalTasks = stories.reduce((n, s) => n + (s.taskCount || 0), 0);
  const header     = projectName ? `<p style="margin:0 0 12px;font-size:15px">Project: <strong>${escapeHtml(projectName)}</strong></p>` : '';
  const rows       = stories.map(s => {
    const icon    = s.status === 'synced' ? '✅' : s.status === 'sync-failed' ? '⚠️' : '💾';
    const pmStr   = s.pmIds && s.pmIds.length > 0 ? s.pmIds.map(id => '#' + id).join(', ') : '—';
    return `
    <tr>
      <td style="${TD}">${escapeHtml(s.storyId)}</td>
      <td style="${TD}">${escapeHtml(s.title || '—')}</td>
      <td style="${TD}">${escapeHtml(s.epicId || '—')}</td>
      <td style="${TD};text-align:center">${s.taskCount || 0}</td>
      <td style="${TD}">${escapeHtml(pmStr)}</td>
      <td style="${TD};text-align:center">${icon}</td>
    </tr>`;
  }).join('');

  let crossFlagsHtml = '';
  if (crossStoryFlags && crossStoryFlags.length > 0) {
    const items = crossStoryFlags.map(f => `<li style="margin:4px 0;font-size:13px">${escapeHtml(f)}</li>`).join('');
    crossFlagsHtml = `
    <p style="margin:16px 0 6px;font-size:13px;font-weight:600">Cross-Story Notes</p>
    <ul style="margin:0;padding-left:20px">${items}</ul>`;
  }

  const tableHtml = `${header}
    <p style="margin:0 0 12px;font-size:13px">Total tasks: <strong>${totalTasks}</strong> across <strong>${stories.length}</strong> stor${stories.length !== 1 ? 'ies' : 'y'}</p>
    <table style="border-collapse:collapse;width:100%">
      <thead><tr>
        <th style="${TH}">Story</th><th style="${TH}">Title</th><th style="${TH}">Epic</th>
        <th style="${TH};text-align:center">Tasks</th><th style="${TH}">PM IDs</th><th style="${TH};text-align:center">Status</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>${crossFlagsHtml}`;
  return wrapEmail(meta, tableHtml);
}

function buildReleaseGeneratedHtml(meta, { storyId, version, executiveSummary, epicGroups, qualityGates, knownIssues }) {
  const gateIcon = (val) => {
    const u = String(val || '').toUpperCase();
    return u === 'PASS' ? '✅ PASS' : u === 'FAIL' ? '❌ FAIL' : '➖ N/A';
  };
  const gq = qualityGates || {};
  const gatesHtml = `
    <table style="border-collapse:collapse;width:100%;margin:8px 0 14px">
      <thead><tr>
        <th style="${TH}">Security</th><th style="${TH}">Performance</th>
        <th style="${TH}">Accessibility</th><th style="${TH}">Data Integrity</th>
      </tr></thead>
      <tbody><tr>
        <td style="${TD};text-align:center">${gateIcon(gq.security)}</td>
        <td style="${TD};text-align:center">${gateIcon(gq.performance)}</td>
        <td style="${TD};text-align:center">${gateIcon(gq.accessibility)}</td>
        <td style="${TD};text-align:center">${gateIcon(gq.dataIntegrity)}</td>
      </tr></tbody>
    </table>`;

  const storiesHtml = (epicGroups || []).map(eg => {
    const rows = (eg.stories || []).map(s => `
      <tr>
        <td style="${TD};white-space:nowrap">${escapeHtml(s.id)}</td>
        <td style="${TD}">${escapeHtml(s.title || '')}</td>
        <td style="${TD}">${escapeHtml(s.summary || '')}</td>
        <td style="${TD};white-space:nowrap">${escapeHtml(s.testOutcome || '')}</td>
      </tr>`).join('');
    return `
      <p style="margin:14px 0 4px;font-size:13px;font-weight:600">📦 ${escapeHtml(eg.epicTitle || eg.epicId || 'Stories')}</p>
      <table style="border-collapse:collapse;width:100%">
        <thead><tr>
          <th style="${TH}">ID</th><th style="${TH}">Title</th>
          <th style="${TH}">What changed</th><th style="${TH}">QA</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }).join('');

  const issuesHtml = (knownIssues || []).length > 0
    ? `<p style="margin:14px 0 4px;font-size:13px;font-weight:600">⚠️ Known Issues</p>` +
      (knownIssues || []).map(i => `<p style="margin:2px 0 2px 8px;font-size:13px">• ${escapeHtml(i)}</p>`).join('')
    : '';

  const bodyHtml = `
    <p style="margin:0 0 6px;font-size:15px"><strong>${escapeHtml(storyId)}</strong>${version ? `<span style="margin-left:8px;font-size:12px;color:#666">v${escapeHtml(version)}</span>` : ''}</p>
    ${executiveSummary ? `<p style="margin:0 0 12px;font-size:13px;color:#444;font-style:italic">${escapeHtml(executiveSummary)}</p>` : ''}
    <p style="margin:10px 0 4px;font-size:13px;font-weight:600">🔍 Quality Gates</p>
    ${gatesHtml}
    ${storiesHtml}
    ${issuesHtml}
    <p style="margin:16px 0 0;font-size:11px;color:#888">📎 PDF release notes are attached to this email.</p>`;

  return wrapEmail(meta, bodyHtml);
}

const escapeHtml = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// These two say everything in one sentence; their single fields are there for cards.
const SENTENCE_EVENTS = ['design-final', 'dev-kickoff'];

function buildHtml(event, storyId, extras) {
  const meta    = EVENT_META[event] || { emoji: '📌', title: event };
  const shown   = SENTENCE_EVENTS.includes(event) && extras.summary ? { [event === 'design-final' ? 'Design' : 'Title']: extras.title, Details: extras.summary } : extras;
  const details = Object.entries(shown)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `<tr><td style="padding:4px 8px;color:#666">${k}</td><td style="padding:4px 8px">${escapeHtml(v)}</td></tr>`)
    .join('');

  return `<!DOCTYPE html>
<html>
<body style="font-family:Arial,sans-serif;margin:0;padding:20px;background:#f5f5f5">
  <div style="max-width:520px;margin:auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,.12)">
    <div style="background:#0078d4;padding:16px 20px">
      <span style="font-size:22px">${meta.emoji}</span>
      <span style="color:#fff;font-size:18px;font-weight:600;margin-left:8px">${meta.title}</span>
    </div>
    <div style="padding:20px">
      ${storyId ? `<p style="margin:0 0 12px;font-size:15px">Story: <strong>${escapeHtml(storyId)}</strong></p>` : ''}
      ${details ? `<table style="border-collapse:collapse;width:100%">${details}</table>` : ''}
      <hr style="margin:16px 0;border:none;border-top:1px solid #eee">
      <p style="margin:0;font-size:12px;color:#999">Sent by Evyasys · <a href="https://github.com/Evyasys-Software-Solutions/EvyaGovernance" style="color:#0078d4;text-decoration:none">EvyaGovernance</a></p>
    </div>
  </div>
</body>
</html>`;
}

async function send(cfg, { event, storyId, ...extras }, log) {
  const meta  = EVENT_META[event] || { emoji: '📌', title: event };
  let subject, html;

  if (event === 'epics-created') {
    subject = `[Evyasys] ${meta.emoji} ${meta.title} (${(extras.epics || []).length} epic(s))`;
    html    = buildEpicsHtml(meta, extras.epics || []);
  } else if (event === 'stories-batch-created') {
    const count = (extras.stories || []).length;
    subject = `[Evyasys] ${meta.emoji} ${meta.title}: ${count} stor${count !== 1 ? 'ies' : 'y'}${extras.projectName ? ' — ' + extras.projectName : ''}`;
    html    = buildStoriesBatchHtml(meta, extras.stories || [], extras.projectName || '');
  } else if (event === 'subtasks-batch-created') {
    const storyList  = extras.stories || [];
    const totalTasks = storyList.reduce((n, s) => n + (s.taskCount || 0), 0);
    subject = `[Evyasys] ${meta.emoji} ${meta.title}: ${totalTasks} task${totalTasks !== 1 ? 's' : ''} across ${storyList.length} stor${storyList.length !== 1 ? 'ies' : 'y'}${extras.projectName ? ' — ' + extras.projectName : ''}`;
    html    = buildSubtasksBatchHtml(meta, storyList, extras.sharedTasks || [], extras.crossStoryFlags || [], extras.projectName || '');
  } else if (event === 'release-generated') {
    const vStr = extras.version ? ` v${extras.version}` : '';
    subject = `[Evyasys] 🚀 Release Notes: ${storyId}${vStr}`;
    html    = buildReleaseGeneratedHtml(meta, { storyId, ...extras });
  } else {
    subject = `[Evyasys] ${meta.emoji} ${meta.title}: ${storyId || extras.title || ''}`;
    html    = buildHtml(event, storyId, extras);
  }

  // Attach the PDF for release notes (nodemailer attachments API)
  const attachments = (event === 'release-generated' && extras.pdfFile && fs.existsSync(extras.pdfFile))
    ? [{ filename: path.basename(extras.pdfFile), path: extras.pdfFile }]
    : [];

  const transporter = getMailer(cfg, log);
  return transporter.sendMail({
    from:        cfg.email.from || cfg.email.smtpUser,
    to:          cfg.email.to,
    subject,
    html,
    attachments,
  });
}

module.exports = { send };
