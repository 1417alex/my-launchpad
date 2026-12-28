'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, HardDrive, Lock, Rocket, Sliders } from 'lucide-react';
import { useLaunchpad } from '@/components/RoleProvider';
import type { StorageConnectionStatus, StorageProviderKey } from '@/types/launchpad';

interface ProviderRow {
  key: StorageProviderKey;
  label: string;
  isDefaultRemote: boolean;
  description: string;
  requiredEnvVars: string[];
  configured: boolean;
  status: StorageConnectionStatus;
}

const ALL_STATUSES: StorageConnectionStatus[] = [
  'Local demo',
  'Not connected',
  'Checking',
  'Ready',
  'Quota reached',
  'Error',
];

export default function OperatorWorkspacePage() {
  const { branding, updateBranding, activeStorageProvider, setActiveStorageProvider, proposal, role } = useLaunchpad();
  const [brandName, setBrandName] = useState(branding.name);
  const [tagline, setTagline] = useState(branding.tagline);
  const [accentHex, setAccentHex] = useState(branding.accentHex);
  const [brandSaved, setBrandSaved] = useState<string | null>(null);

  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [testMessages, setTestMessages] = useState<Record<string, string>>({});
  const [testingKey, setTestingKey] = useState<StorageProviderKey | null>(null);

  const [authenticated, setAuthenticated] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [dryRunResult, setDryRunResult] = useState<string | null>(null);

  useEffect(() => {
    setBrandName(branding.name);
    setTagline(branding.tagline);
    setAccentHex(branding.accentHex);
  }, [branding]);

  useEffect(() => {
    fetch('/api/storage/test')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.providers) setProviders(data.providers);
      })
      .catch(() => {});
  }, []);

  async function saveBrand() {
    await updateBranding({ name: brandName.trim() || 'My Launchpad', tagline: tagline.trim(), accentHex });
    setBrandSaved('Branding saved locally to .local-data/store.json.');
  }

  async function runConnectionTest(key: StorageProviderKey) {
    setTestingKey(key);
    setProviders((prev) => prev.map((p) => (p.key === key ? { ...p, status: 'Checking' } : p)));
    try {
      const res = await fetch('/api/storage/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: key }),
      });
      const data = (await res.json()) as { status?: StorageConnectionStatus; message?: string };
      setProviders((prev) =>
        prev.map((p) => (p.key === key ? { ...p, status: data.status || 'Error' } : p)),
      );
      setTestMessages((prev) => ({ ...prev, [key]: data.message || 'Check completed.' }));
    } catch {
      setProviders((prev) => prev.map((p) => (p.key === key ? { ...p, status: 'Error' } : p)));
      setTestMessages((prev) => ({ ...prev, [key]: 'Could not reach /api/storage/test.' }));
    } finally {
      setTestingKey(null);
    }
  }

  const readinessChecks = [
    { label: 'Node 24.18.0 runtime verified (target in .nvmrc)', ok: false, note: 'Check SETUP_REQUIRED.md' },
    { label: 'GIWA Sepolia RPC URL configured', ok: false, note: 'Supply NEXT_PUBLIC_GIWA_SEPOLIA_RPC_URL' },
    { label: 'Registry & LaunchFactory resolved via quickstart:verify', ok: false, note: 'Not fabricated in DEMO' },
    {
      label: '6.5 WETH dual graduation safety checkboxes confirmed',
      ok: proposal.ownerConfirmedReserveCheck && proposal.ownerConfirmedBaseTokenCheck,
      note: 'Review on 6.5 WETH Policy page',
    },
    { label: 'Local durable store & media folders ready', ok: true, note: '.local-data/ active' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-graphite-900">Operator Workspace</h1>
        <p className="mt-1 text-sm text-graphite-500">
          Manage presentation settings, media & storage adapters, and the deployment readiness dry-run screen. Active
          scenario: <strong className="capitalize">{role}</strong> (DEMO mode never grants live authority).
        </p>
      </div>

      {/* Branding & Presentation */}
      <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-accent-600" />
          <h2 className="text-sm font-semibold text-graphite-900">Branding & Presentation Settings</h2>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
          <label className="space-y-1">
            <span className="text-graphite-500">Site Name</span>
            <input
              type="text"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-graphite-900"
            />
          </label>
          <label className="space-y-1 md:col-span-2">
            <span className="text-graphite-500">Tagline</span>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 text-graphite-900"
            />
          </label>
          <label className="space-y-1">
            <span className="text-graphite-500">Accent Color (restrained violet default)</span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={accentHex}
                onChange={(e) => setAccentHex(e.target.value)}
                className="h-9 w-12 cursor-pointer rounded border border-graphite-100 bg-canvas"
              />
              <input
                type="text"
                value={accentHex}
                onChange={(e) => setAccentHex(e.target.value)}
                className="w-full rounded-lg border border-graphite-100 bg-canvas px-3 py-2 font-mono text-graphite-900"
              />
            </div>
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void saveBrand()}
            className="rounded-lg bg-accent-600 px-4 py-2 text-xs font-medium text-white hover:bg-accent-500"
          >
            Save Branding
          </button>
          {brandSaved && <span className="text-xs text-accent-600">{brandSaved}</span>}
        </div>
      </section>

      {/* Media & Storage panel */}
      <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-accent-600" />
            <h2 className="text-sm font-semibold text-graphite-900">Media & Storage</h2>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[10px] text-graphite-500">
            {ALL_STATUSES.map((st) => (
              <span key={st} className="rounded-full border border-graphite-100 bg-canvas px-2 py-0.5">
                {st}
              </span>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {providers.map((p) => {
            const active = activeStorageProvider === p.key;
            return (
              <div
                key={p.key}
                className={`space-y-2.5 rounded-xl border p-4 text-xs ${
                  active ? 'border-accent-600 bg-accent-50/40' : 'border-graphite-100 bg-canvas/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-graphite-900">
                    {p.label}{' '}
                    {p.isDefaultRemote && (
                      <span className="ml-1 rounded bg-accent-100 px-1.5 py-0.5 text-[10px] font-medium text-accent-600">
                        Default remote
                      </span>
                    )}
                  </div>
                  <span className="rounded-full border border-graphite-100 bg-surface px-2 py-0.5 text-[10px] font-medium text-graphite-700">
                    {p.status}
                  </span>
                </div>
                <p className="text-graphite-500">{p.description}</p>
                {p.requiredEnvVars.length > 0 && (
                  <div className="text-[11px] text-graphite-500">
                    Env vars: <span className="font-mono">{p.requiredEnvVars.join(', ')}</span>
                  </div>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void setActiveStorageProvider(p.key)}
                    className={`rounded-md px-2.5 py-1.5 font-medium ${
                      active
                        ? 'bg-accent-600 text-white'
                        : 'border border-graphite-100 bg-surface text-graphite-700 hover:bg-canvas'
                    }`}
                  >
                    {active ? 'Selected' : 'Select Provider'}
                  </button>
                  <button
                    type="button"
                    disabled={testingKey === p.key}
                    onClick={() => void runConnectionTest(p.key)}
                    className="rounded-md border border-graphite-100 bg-surface px-2.5 py-1.5 font-medium text-graphite-700 hover:border-accent-600 hover:text-accent-600 disabled:opacity-60"
                  >
                    {testingKey === p.key ? 'Checking...' : 'Test connection'}
                  </button>
                </div>
                {testMessages[p.key] && <p className="text-[11px] text-graphite-600">{testMessages[p.key]}</p>}
              </div>
            );
          })}
        </div>
      </section>

      {/* Authenticated Deployment screen */}
      <section className="space-y-4 rounded-xl border border-graphite-100 bg-surface p-5">
        <div className="flex items-center gap-2">
          <Rocket className="h-4 w-4 text-accent-600" />
          <h2 className="text-sm font-semibold text-graphite-900">Deployment (Authenticated Gate)</h2>
        </div>

        {!authenticated ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-graphite-100 bg-canvas p-4 text-xs">
            <Lock className="h-4 w-4 text-graphite-500" />
            <span className="text-graphite-700">
              DEMO gate: enter any local preview note (or leave blank) to unlock the readiness dry-run view. This does
              NOT grant real deployment authority.
            </span>
            <input
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder="Local preview gate"
              className="rounded-lg border border-graphite-100 bg-surface px-3 py-1.5"
            />
            <button
              type="button"
              onClick={() => setAuthenticated(true)}
              className="rounded-lg bg-accent-600 px-3 py-1.5 font-medium text-white hover:bg-accent-500"
            >
              Open Dry-Run Screen
            </button>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              {readinessChecks.map((check) => (
                <div key={check.label} className="flex items-center justify-between gap-2 rounded-lg bg-canvas p-3">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className={`h-4 w-4 ${check.ok ? 'text-accent-600' : 'text-graphite-300'}`} />
                    <span className="font-medium text-graphite-900">{check.label}</span>
                  </div>
                  <span className="text-[11px] text-graphite-500">{check.note}</span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  setDryRunResult(
                    'DEMO dry run completed: 1 local check passed, 3 live deployment prerequisites pending. Real deployment is strictly blocked in DEMO mode.',
                  )
                }
                className="rounded-lg bg-accent-600 px-4 py-2 font-medium text-white hover:bg-accent-500"
              >
                Run Readiness Dry Run (DEMO)
              </button>
              <button
                type="button"
                disabled
                className="cursor-not-allowed rounded-lg border border-graphite-100 bg-canvas px-4 py-2 font-medium text-graphite-400"
              >
                Deploy Live (Disabled in DEMO)
              </button>
            </div>

            {dryRunResult && (
              <p className="rounded-lg border border-accent-100 bg-accent-50 p-3 text-graphite-700">{dryRunResult}</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
