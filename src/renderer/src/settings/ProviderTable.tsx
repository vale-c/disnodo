import { Check, Minus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { agentProvider, type ProviderDiagnosis, type ProviderReport } from '@shared/agents';
import styles from './SettingsDialog.module.css';

/**
 * Every agent Disnodo knows: whether the login shell finds it, its version, and what Disnodo
 * supports for it. Installed agents come first; the rest open on request.
 */
export function ProviderTable() {
  const [report, setReport] = useState<ProviderReport>();
  const [showMissing, setShowMissing] = useState(false);
  useEffect(() => {
    let current = true;
    void window.disnodo.workspaces.diagnoseAgents().then((found) => {
      if (current) setReport(found);
    });
    return () => {
      current = false;
    };
  }, []);
  if (!report) {
    return (
      <p className={styles.providerNote} role="status">
        Checking installed agents…
      </p>
    );
  }
  const installed = report.providers.filter(({ install }) => install.kind === 'found');
  const missing = report.providers.filter(({ install }) => install.kind === 'missing');
  const missingShown = showMissing || installed.length === 0;
  // Most missing agents share one fix, so it is said once, under the rows it fixes.
  const fixes = missingShown
    ? [...new Set(missing.map(({ install }) => (install.kind === 'missing' ? install.fix : '')))]
    : [];
  return (
    <>
      <table className={styles.providers} aria-label="Agent providers">
        <thead>
          <tr>
            <th scope="col">Agent</th>
            <th scope="col">Version</th>
            <th scope="col" title="Reports working, waiting and done to Disnodo (OSC 7501)">
              Status
            </th>
            <th scope="col" title="Picks up its own session by id after Disnodo quits">
              Resume
            </th>
            <th scope="col" title="Another agent can start and follow it with the disnodo command">
              Delegation
            </th>
          </tr>
        </thead>
        <tbody>
          {installed.length === 0 && (
            <tr>
              <td colSpan={5} className={styles.providerEmpty}>
                Your login shell finds none of the agents below.
              </td>
            </tr>
          )}
          {installed.map((provider) => (
            <ProviderRow key={provider.id} provider={provider} delegation={report.delegation} />
          ))}
          {missingShown &&
            missing.map((provider) => (
              <ProviderRow key={provider.id} provider={provider} delegation={report.delegation} />
            ))}
        </tbody>
      </table>
      {fixes.map((fix) => (
        <p key={fix} className={styles.providerNote}>
          {fix}
        </p>
      ))}
      {missing.length > 0 && installed.length > 0 && (
        <button
          type="button"
          className={styles.providerToggle}
          aria-expanded={showMissing}
          onClick={() => {
            setShowMissing((shown) => !shown);
          }}
        >
          {showMissing ? 'Hide' : 'Show'} {missing.length} not installed
        </button>
      )}
    </>
  );
}

function ProviderRow({
  provider,
  delegation,
}: {
  provider: ProviderDiagnosis;
  delegation: boolean;
}) {
  const { install } = provider;
  const { integration, resume } = agentProvider(provider.id);
  const native = integration === 'native';
  const detail =
    install.kind === 'missing'
      ? install.reason
      : install.version.kind === 'unknown'
        ? install.version.reason
        : install.path;
  return (
    <tr data-installed={install.kind === 'found'}>
      <th scope="row">
        <span className={styles.providerName}>{provider.name}</span>
        <span
          className={
            install.kind === 'found' && install.version.kind === 'known'
              ? styles.providerPath
              : styles.providerReason
          }
          title={detail}
        >
          {detail}
        </span>
      </th>
      <td className={styles.providerVersion}>
        {install.kind === 'missing'
          ? 'Not found'
          : install.version.kind === 'known'
            ? install.version.text
            : 'Unknown'}
      </td>
      <td>
        <Supported value={native} />
      </td>
      <td>
        <Supported value={resume !== undefined} />
      </td>
      <td>
        {!delegation ? (
          <span title="Delegation is off on this platform">Off</span>
        ) : native ? (
          <Supported value />
        ) : (
          <span title="It can be delegated to, but disnodo wait needs its status reports">
            No wait
          </span>
        )}
      </td>
    </tr>
  );
}

function Supported({ value }: { value: boolean }) {
  return value ? (
    <Check className={styles.providerYes} aria-label="Yes" role="img" />
  ) : (
    <Minus className={styles.providerNo} aria-label="No" role="img" />
  );
}
