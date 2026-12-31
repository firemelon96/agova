'use client';

import {
  addDomainRequestSchema,
  domainResponseSchema,
  type DomainRecord,
  type DomainResponse,
} from '@agova/validation';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, Copy } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { API_GENERIC_ERROR, apiErrorMessage, apiRequest } from '@/lib/api-client';
import { formatInstant } from '@/lib/bookings';
import {
  DOMAIN_STATUS,
  readDomain,
  RECORD_PURPOSE,
  RECORD_STATUS,
  recordHelp,
  recordsSummary,
} from '@/lib/domains';
import { notify } from '@/lib/notify';

type Domain = NonNullable<DomainResponse['domain']>;
type Busy = 'add' | 'check' | 'main' | 'remove' | null;
type Call = (
  busy: Exclude<Busy, null>,
  path: '' | '/check' | '/main-address',
  method: 'POST' | 'PUT' | 'DELETE',
  body?: object,
) => Promise<DomainResponse | null>;

interface DomainSettingsProps {
  organizationId: string;
  initial: DomainResponse;
  timezone: string;
  /** Where the website is without the domain, such as "getkumpas.com/b/el-nido-tours". */
  kumpasAddress: string | null;
  /** The owner and admins (`settings:manage`); staff read the domain only. */
  canManage: boolean;
  onPlan: boolean;
}

/**
 * The Website page's "Domain" tab (ADR-0017 decision 8): add a domain, copy its DNS records, see
 * what is still wrong, and choose the main address once it is live. The API checks everything.
 */
export function DomainSettings({
  organizationId,
  initial,
  timezone,
  kumpasAddress,
  canManage,
  onPlan,
}: DomainSettingsProps) {
  const router = useRouter();
  const [{ domain }, setState] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [confirming, setConfirming] = useState(false);

  const call: Call = async (action, path, method, body) => {
    setError(null);
    setBusy(action);
    try {
      const res = await apiRequest(
        `/api/v1/organizations/${organizationId}/domain${path}`,
        method,
        body,
      );
      if (!res.ok) {
        setError(await apiErrorMessage(res));
        return null;
      }
      const parsed = domainResponseSchema.safeParse(await res.json());
      if (!parsed.success) {
        setError(API_GENERIC_ERROR);
        return null;
      }
      setState(parsed.data);
      router.refresh();
      return parsed.data;
    } catch {
      notify.networkError();
      return null;
    } finally {
      setBusy(null);
    }
  };

  async function remove() {
    if (!(await call('remove', '', 'DELETE'))) return;
    setConfirming(false);
    notify.success('Domain removed.');
  }

  if (!domain) {
    return canManage ? (
      <AddDomain
        kumpasAddress={kumpasAddress}
        pending={busy === 'add'}
        error={error}
        onAdd={(name) => void call('add', '', 'POST', { domain: name })}
      />
    ) : (
      <Notice tone="info">
        Your business has no domain of its own yet. Only the owner and admins can add one.
      </Notice>
    );
  }

  const lastChecked = domain.lastCheckedAt
    ? `Last checked ${formatInstant(domain.lastCheckedAt, timezone)}.`
    : 'Not checked yet.';
  const status = DOMAIN_STATUS[domain.status];
  const waiting = domain.status === 'PENDING' || domain.status === 'OFF';
  const broken = domain.records.some((r) => r.status !== 'OK' && r.status !== 'UNKNOWN');
  const showRecords = waiting || (domain.status === 'LIVE' && broken);

  return (
    <div className="grid gap-6">
      {!onPlan && (
        <Notice tone="info">
          Your plan is Booking page and widget, so this domain no longer shows your website. It
          works again on the Website plan, or you can remove it.
        </Notice>
      )}
      {onPlan && !canManage && (
        <Notice tone="info">Only the owner and admins can change the domain.</Notice>
      )}
      <section
        aria-labelledby="domain-heading"
        className="grid gap-4 rounded-xl border bg-card p-6"
        data-testid="domain-status"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="domain-heading" className="font-semibold break-all">
                {domain.hostname}
              </h2>
              <Badge variant={status.variant} data-testid="domain-status-badge">
                {status.label}
              </Badge>
            </div>
            {domain.status === 'LIVE' ? (
              <a
                href={`https://${domain.mainHost}`}
                target="_blank"
                rel="noopener"
                className="text-sm font-medium break-all text-primary underline-offset-4 hover:underline"
              >
                https://{domain.mainHost}
              </a>
            ) : (
              <p className="text-sm text-muted-foreground">
                {domain.status === 'PENDING' &&
                  `${lastChecked} We also check by ourselves every hour.`}
                {domain.status === 'VERIFIED' &&
                  'All your records are right. You have nothing more to do.'}
                {domain.status === 'OFF' &&
                  `Stopped pointing to Kumpas${domain.offAt ? ` on ${formatInstant(domain.offAt, timezone)}` : ''}.`}
              </p>
            )}
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {onPlan && showRecords && (
                <Button
                  type="button"
                  onClick={() => void call('check', '/check', 'POST')}
                  disabled={busy !== null}
                >
                  {busy === 'check' ? 'Checking…' : 'Check now'}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="border-destructive/30 text-destructive hover:bg-destructive/5 hover:text-destructive"
                onClick={() => {
                  setError(null);
                  setConfirming(true);
                }}
                disabled={busy !== null}
              >
                Remove
              </Button>
            </div>
          )}
        </div>
        {domain.status !== 'OFF' && <Progress status={domain.status} />}
        {domain.status === 'VERIFIED' && (
          <>
            <Notice tone="info">
              The Kumpas team is adding the security certificate. We will email you when your domain
              is live.
            </Notice>
            {kumpasAddress && (
              <p className="text-sm text-muted-foreground">
                Until then, share <KumpasLink address={kumpasAddress} />.
              </p>
            )}
          </>
        )}
        {domain.status === 'LIVE' && (
          <p className="text-sm text-muted-foreground">
            Checked every day. {lastChecked}
            {kumpasAddress && (
              <>
                {' '}
                <KumpasLink address={kumpasAddress} /> keeps working too.
              </>
            )}
          </p>
        )}
        {domain.status === 'OFF' && onPlan && (
          <Notice tone="error">
            Guests can’t reach your website at {domain.mainHost} right now.
            {kumpasAddress && ` Share ${kumpasAddress} until this is fixed.`}
          </Notice>
        )}
        {error && !confirming && <Notice tone="error">{error}</Notice>}
      </section>

      {showRecords && (
        <>
          <Panel
            id="domain-records"
            title={
              domain.status === 'PENDING'
                ? `Add these ${domain.records.length} records`
                : 'Fix your records'
            }
            description={
              recordsSummary(domain.records) +
              (domain.status === 'OFF'
                ? ' Once all are right, your domain comes back by itself.'
                : '')
            }
          >
            <Records records={domain.records} />
          </Panel>
          <Panel id="domain-help" title="Where do I add these?">
            <ol className="grid list-decimal gap-1.5 pl-5 text-sm">
              <li>Sign in where you bought the domain, and open its DNS settings.</li>
              <li>
                Add each record exactly as shown. If one with the same type and name exists, change
                it.
              </li>
              <li>
                Come back and press Check now. Changes usually show within an hour, but can take up
                to two days.
              </li>
            </ol>
            <p className="text-sm text-muted-foreground">
              Leave your email records (MX) as they are, so your email keeps working. Some providers
              want the full name, such as{' '}
              <span className="font-mono text-xs break-all">{domain.records[0]?.fullName}</span>.
            </p>
          </Panel>
        </>
      )}

      {domain.status === 'LIVE' && (
        <>
          {domain.withWww && (
            <MainAddress
              key={String(domain.useWww)}
              domain={domain}
              canManage={canManage && onPlan}
              pending={busy !== null}
              onSave={async (useWww) => {
                if (await call('main', '/main-address', 'PUT', { useWww })) {
                  notify.success('Main address saved.');
                }
              }}
            />
          )}
          <Panel id="domain-notes" title="Good to know">
            <ul className="grid list-disc gap-1.5 pl-5 text-sm">
              <li>Guests browse, book and pay their deposit from your domain.</li>
              <li>
                Links in booking emails use Kumpas’s own address, so they work even if your domain
                expires.
              </li>
              <li>Renew the domain with your domain seller every year.</li>
            </ul>
          </Panel>
        </>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove ${domain.hostname}?`}
        description={
          <>
            Guests who open it will no longer find your website. Your bookings are not affected
            {kumpasAddress && `, and your website stays at ${kumpasAddress}`}. To use the domain
            again, you would add it from the start.
          </>
        }
        confirmLabel="Remove domain"
        pending={busy === 'remove'}
        onConfirm={() => void remove()}
        error={error && <Notice tone="error">{error}</Notice>}
      />
    </div>
  );
}

function KumpasLink({ address }: { address: string }) {
  return (
    <a
      href={address.slice(address.indexOf('/'))}
      target="_blank"
      rel="noopener"
      className="font-medium break-all text-primary underline-offset-4 hover:underline"
    >
      {address}
    </a>
  );
}

function Panel({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="grid gap-4 rounded-xl border bg-card p-6">
      <div className="grid gap-0.5">
        <h2 id={id} className="font-semibold">
          {title}
        </h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

const STEPS = ['Add the records', 'Kumpas sets it up', 'Live'];

function Progress({ status }: { status: 'PENDING' | 'VERIFIED' | 'LIVE' }) {
  const current = { PENDING: 0, VERIFIED: 1, LIVE: 3 }[status];
  return (
    <ol aria-label="Progress" className="flex flex-wrap gap-x-6 gap-y-2.5 text-sm">
      {STEPS.map((step, index) => (
        <li
          key={step}
          aria-current={index === current ? 'step' : undefined}
          className={`flex items-center gap-2 ${index === current ? 'font-semibold' : 'font-medium'} ${index > current ? 'text-muted-foreground' : ''}`}
        >
          <span
            className={`grid size-6 place-items-center rounded-full border text-xs ${
              index < current
                ? 'border-success/30 bg-success-subtle text-success-text'
                : index === current
                  ? 'border-primary bg-primary text-primary-foreground'
                  : ''
            }`}
          >
            {index < current ? <Check className="size-3" aria-label="Done" /> : index + 1}
          </span>
          {step}
        </li>
      ))}
    </ol>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      notify.error('Could not copy. Select the text instead.');
    }
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="shrink-0 text-muted-foreground"
        aria-label={`Copy ${label}`}
        onClick={() => void copy()}
      >
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </Button>
      <span role="status" className="sr-only">
        {copied ? 'Copied' : ''}
      </span>
    </>
  );
}

function RecordState({ record }: { record: DomainRecord }) {
  const { label, variant } = RECORD_STATUS[record.status];
  return <Badge variant={variant}>{label}</Badge>;
}

function RecordHelp({ record }: { record: DomainRecord }) {
  const help = recordHelp(record);
  if (!help) return null;
  return (
    <p
      className={`text-xs break-words ${record.status === 'UNKNOWN' ? 'text-muted-foreground' : 'text-destructive-text'}`}
    >
      {help}
    </p>
  );
}

/** A table on wide screens; cards on phones, where copying name and value matters most. */
function Records({ records }: { records: readonly DomainRecord[] }) {
  return (
    <>
      <div className="hidden rounded-lg border md:block" data-testid="domain-records-table">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[11%] px-3">Type</TableHead>
              <TableHead className="w-[17%] px-3">Name</TableHead>
              <TableHead className="px-3">Value</TableHead>
              <TableHead className="w-[32%] px-3">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {records.map((record) => (
              <TableRow key={record.purpose}>
                <TableCell className="px-3 align-top font-mono text-xs leading-9 font-semibold">
                  {record.type}
                </TableCell>
                <TableCell className="px-3 align-top font-mono text-xs leading-9 break-all whitespace-normal">
                  {record.name}
                </TableCell>
                <TableCell className="px-3 align-top whitespace-normal">
                  <div className="flex items-center gap-1">
                    <span className="font-mono text-xs break-all">{record.value}</span>
                    <CopyButton value={record.value} label={`the ${record.type} value`} />
                  </div>
                  <p className="text-xs text-muted-foreground">{RECORD_PURPOSE[record.purpose]}</p>
                </TableCell>
                <TableCell className="px-3 align-top whitespace-normal">
                  <div className="grid gap-1.5 pt-1.5">
                    <RecordState record={record} />
                    <RecordHelp record={record} />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="grid gap-3 md:hidden">
        {records.map((record) => (
          <li key={record.purpose} className="grid gap-2 rounded-lg border p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold">{record.type}</span>
              <RecordState record={record} />
            </div>
            {(['name', 'value'] as const).map((part) => (
              <div key={part} className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-xs text-muted-foreground">
                  {part === 'name' ? 'Name' : 'Value'}
                </span>
                <span className="min-w-0 flex-1 font-mono text-xs break-all">{record[part]}</span>
                <CopyButton value={record[part]} label={`the ${record.type} ${part}`} />
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{RECORD_PURPOSE[record.purpose]}</p>
            <RecordHelp record={record} />
          </li>
        ))}
      </ul>
    </>
  );
}

function ChoiceCard({
  name,
  checked,
  onChoose,
  disabled = false,
  title,
  hint,
}: {
  name: string;
  checked: boolean;
  onChoose: () => void;
  disabled?: boolean;
  title: string;
  hint: string;
}) {
  return (
    <label className="flex flex-[1_1_16rem] cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm has-checked:border-primary has-checked:bg-primary/5 has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-70">
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChoose}
        disabled={disabled}
        className="mt-1 accent-primary"
      />
      <span className="grid min-w-0">
        <span className="font-semibold break-all">{title}</span>
        <span className="text-xs break-words text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

function AddDomain({
  kumpasAddress,
  pending,
  error,
  onAdd,
}: {
  kumpasAddress: string | null;
  pending: boolean;
  error: string | null;
  onAdd: (name: string) => void;
}) {
  const [keepSite, setKeepSite] = useState(false);
  const form = useForm<
    z.input<typeof addDomainRequestSchema>,
    unknown,
    z.output<typeof addDomainRequestSchema>
  >({ resolver: zodResolver(addDomainRequestSchema), defaultValues: { domain: '' } });
  const typed = readDomain(useWatch({ control: form.control, name: 'domain' }));
  // A part of a domain, such as book.example.com, never replaces the website on the domain itself.
  const asks = typed === null || typed.book !== null;
  return (
    <Panel id="domain-add" title="Use your own domain">
      <p className="-mt-3 text-sm text-muted-foreground">
        Guests see your website and book at your own address.
        {kumpasAddress && (
          <>
            {' '}
            <KumpasLink address={kumpasAddress} /> keeps working.
          </>
        )}
      </p>
      <form
        noValidate
        className="grid gap-4"
        onSubmit={(event) =>
          void form.handleSubmit(({ domain }) =>
            onAdd((keepSite && readDomain(domain)?.book) || domain),
          )(event)
        }
      >
        <div className="max-w-md">
          <FormField
            control={form.control}
            name="domain"
            label="Your domain"
            placeholder="yourbusiness.com"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            hint="Without https://. You buy the domain yourself, from any domain seller; Kumpas does not sell them."
          />
        </div>
        {asks && (
          <>
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">
                Is there a website on this domain now?
              </legend>
              <div className="flex flex-wrap gap-3">
                <ChoiceCard
                  name="existing-site"
                  checked={!keepSite}
                  onChoose={() => setKeepSite(false)}
                  title="No, or I want to replace it"
                  hint="Your Kumpas website will show there."
                />
                <ChoiceCard
                  name="existing-site"
                  checked={keepSite}
                  onChoose={() => setKeepSite(true)}
                  title="Yes, and I want to keep it"
                  hint={`Kumpas will use ${typed?.book ?? 'book.yourbusiness.com'} instead.`}
                />
              </div>
            </fieldset>
            {!keepSite && (
              <Alert variant="warning" role="note">
                <AlertDescription>
                  Connecting a domain that already has a website replaces that website for visitors.
                </AlertDescription>
              </Alert>
            )}
          </>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <div>
          <Button type="submit" disabled={pending}>
            {pending ? 'Adding…' : 'Continue'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function MainAddress({
  domain,
  canManage,
  pending,
  onSave,
}: {
  domain: Domain;
  canManage: boolean;
  pending: boolean;
  onSave: (useWww: boolean) => Promise<void>;
}) {
  const [useWww, setUseWww] = useState(domain.useWww);
  return (
    <Panel
      id="domain-main-address"
      title="Main address"
      description="Both work. Guests who open the other one are sent to this one."
    >
      <fieldset
        aria-labelledby="domain-main-address"
        className="flex flex-wrap gap-3"
        disabled={!canManage || pending}
      >
        <ChoiceCard
          name="main-address"
          checked={!useWww}
          onChoose={() => setUseWww(false)}
          title={domain.hostname}
          hint="Shorter, easier to say"
        />
        <ChoiceCard
          name="main-address"
          checked={useWww}
          onChoose={() => setUseWww(true)}
          title={`www.${domain.hostname}`}
          hint="The older style"
        />
      </fieldset>
      {canManage && (
        <div>
          <Button
            type="button"
            onClick={() => void onSave(useWww)}
            disabled={pending || useWww === domain.useWww}
          >
            Save
          </Button>
        </div>
      )}
    </Panel>
  );
}
