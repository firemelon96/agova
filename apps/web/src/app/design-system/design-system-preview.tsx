'use client';

import {
  CalendarDays,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Info,
  LogOut,
  Moon,
  Plus,
  Settings,
  Sun,
  TriangleAlert,
  User,
} from 'lucide-react';
import { zodResolver } from '@hookform/resolvers/zod';
import { signInFormSchema, type SignInForm } from '@agova/validation';
import { useEffect, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Notice } from '@/components/notice';
import { KumpasLogo } from '@/components/kumpas-logo';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

const brandColours = [
  { name: 'Primary', hex: '#2563EB', use: 'Actions, links' },
  { name: 'Secondary', hex: '#38BDF8', use: 'Highlights (sparingly)' },
  { name: 'Dark', hex: '#101B2D', use: 'Brand surfaces, sidebar' },
  { name: 'Darker', hex: '#0F172A', use: 'Text, dark surfaces' },
  { name: 'Background', hex: '#F8FAFC', use: 'App background' },
  { name: 'Border', hex: '#E2E8F0', use: 'Borders, dividers' },
  { name: 'Success', hex: '#16A34A', use: 'Paid, confirmed' },
  { name: 'Warning', hex: '#F59E0B', use: 'Pending' },
  { name: 'Destructive', hex: '#DC2626', use: 'Errors, cancelled' },
  { name: 'Info', hex: '#0EA5E9', use: 'Information' },
];

// Semantic tokens as pairs: the surface and the text that sits on it.
const tokenPairs = [
  ['background', 'foreground'],
  ['card', 'card-foreground'],
  ['primary', 'primary-foreground'],
  ['secondary', 'secondary-foreground'],
  ['muted', 'muted-foreground'],
  ['accent', 'accent-foreground'],
  ['destructive', 'destructive-foreground'],
  ['brand', 'brand-foreground'],
  ['highlight', 'highlight-foreground'],
  ['success-subtle', 'success-text'],
  ['warning-subtle', 'warning-text'],
  ['info-subtle', 'info-text'],
  ['destructive-subtle', 'destructive-text'],
] as const;

const bookings = [
  { ref: 'BK-1042', customer: 'Maria Santos', service: 'Island hopping tour', status: 'Confirmed' },
  { ref: 'BK-1043', customer: 'James Lee', service: 'Kayak rental', status: 'Pending' },
  { ref: 'BK-1044', customer: 'Ana Reyes', service: 'Spa appointment', status: 'Cancelled' },
  { ref: 'BK-1045', customer: 'Tom Walker', service: 'Snorkelling class', status: 'Paid' },
] as const;

const statusBadge = {
  Confirmed: 'info',
  Pending: 'warning',
  Cancelled: 'danger',
  Paid: 'success',
} as const;

/** A live React Hook Form + Zod form. It sends nothing. */
function ValidatedFormDemo() {
  const [submitted, setSubmitted] = useState<string | null>(null);
  const form = useForm<SignInForm>({
    resolver: zodResolver(signInFormSchema),
    defaultValues: { email: '', password: '' },
  });
  return (
    // method="post": a submit before hydration must not put values in the URL.
    <form
      method="post"
      noValidate
      onSubmit={(event) => void form.handleSubmit((values) => setSubmitted(values.email))(event)}
      className="grid gap-4 sm:max-w-sm"
      aria-labelledby="ds-validated-title"
    >
      <h3 id="ds-validated-title" className="text-sm font-medium">
        Validated form (React Hook Form + Zod)
      </h3>
      <FormField
        control={form.control}
        name="email"
        label="Email"
        type="email"
        autoComplete="off"
        required
      />
      <FormField
        control={form.control}
        name="password"
        label="Password"
        type="password"
        autoComplete="off"
        required
        hint="Submit empty to see the errors."
      />
      {submitted && <Notice tone="success">Valid. Nothing was sent ({submitted}).</Notice>}
      <div className="flex gap-2">
        <Button type="submit">Check</Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            form.reset();
            setSubmitted(null);
          }}
        >
          Reset
        </Button>
      </div>
    </form>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid grid-cols-1 gap-4">
      <h2 id={id} className="text-xl font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

function TokenSwatches() {
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {tokenPairs.map(([surface, text]) => (
        <li
          key={surface}
          className="flex items-center justify-between rounded-md border px-3 py-2 text-xs"
          style={{ background: `var(--${surface})`, color: `var(--${text})` }}
        >
          <span className="font-medium">{surface}</span>
          <span className="opacity-90">{text}</span>
        </li>
      ))}
    </ul>
  );
}

export function DesignSystemPreview() {
  const [dark, setDark] = useState(false);

  // The switch themes the whole document, so dialogs and menus (rendered at the end of
  // <body>) follow it too. Leaving the page restores the light theme.
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    return () => document.documentElement.classList.remove('dark');
  }, [dark]);

  return (
    <main className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-12 px-4 py-10 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Development only
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Kumpas design system</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Tokens and shadcn/ui components as configured in <code>globals.css</code>. See{' '}
            <code>docs/design-system.md</code> for the rules.
          </p>
        </div>
        <Button variant="outline" onClick={() => setDark((d) => !d)} aria-pressed={dark}>
          {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
          {dark ? 'Light theme' : 'Dark theme'}
        </Button>
      </header>

      <Section id="brand" title="Brand">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-center rounded-lg border bg-card p-10">
            <KumpasLogo className="h-12 w-auto text-brand dark:text-foreground" />
          </div>
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg bg-brand p-10 text-brand-foreground">
            <KumpasLogo tone="dark" className="h-12 w-auto text-white" />
            <p className="text-sm opacity-80">Business in Motion.</p>
          </div>
        </div>
      </Section>

      <Section id="colours" title="Colour palette">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {brandColours.map((c) => (
            <li key={c.name} className="overflow-hidden rounded-lg border bg-card">
              <div className="h-14 border-b" style={{ background: c.hex }} />
              <div className="grid gap-0.5 p-3 text-xs">
                <span className="font-medium">{c.name}</span>
                <code className="text-muted-foreground">{c.hex}</code>
                <span className="text-muted-foreground">{c.use}</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="light grid gap-2 rounded-lg border bg-background p-4 text-foreground">
            <h3 className="text-sm font-semibold">Semantic tokens: light</h3>
            <TokenSwatches />
          </div>
          {/* No portals in these panels, so scoped .light and .dark classes are accurate. */}
          <div className="dark">
            <div className="grid gap-2 rounded-lg border bg-background p-4 text-foreground">
              <h3 className="text-sm font-semibold">Semantic tokens: dark</h3>
              <TokenSwatches />
            </div>
          </div>
        </div>
      </Section>

      <Section id="typography" title="Typography">
        <Card>
          <CardContent className="grid gap-6">
            <div>
              <p className="mb-1 text-xs text-muted-foreground">
                Marketing hero · Space Grotesk 700 · 56px
              </p>
              <p className="font-display text-4xl font-bold tracking-tight sm:text-5xl lg:text-hero">
                Business in Motion.
              </p>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">
                Marketing section · Space Grotesk 600 · 36px
              </p>
              <p className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Bookings, payments and customers in one place
              </p>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">
                Dashboard heading · Inter 600 · 24px
              </p>
              <p className="text-2xl font-semibold tracking-tight">Today&apos;s bookings</p>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Card heading · Inter 600 · 16px</p>
              <p className="text-base font-semibold">Upcoming departures</p>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">Body · Inter 400 · 16px / 14px</p>
              <p className="text-base">
                Manage availability, confirm reservations, and keep customers informed.
              </p>
              <p className="text-sm text-muted-foreground">
                Secondary body text for descriptions and supporting details.
              </p>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">
                Caption / label · Inter 500 · 12px
              </p>
              <p className="text-xs font-medium tracking-wide uppercase">Booking reference</p>
            </div>
          </CardContent>
        </Card>
      </Section>

      <Section id="buttons" title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>
            <Plus aria-hidden="true" />
            New booking
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Cancel booking</Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm">Small</Button>
          <Button>Default</Button>
          <Button size="lg">Large</Button>
          <Button size="icon" variant="outline" aria-label="Settings">
            <Settings aria-hidden="true" />
          </Button>
        </div>
      </Section>

      <Section id="forms" title="Inputs and form controls">
        <Card>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="ds-name">Customer name</Label>
              <Input id="ds-name" placeholder="Maria Santos" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ds-date">Date</Label>
              <Input id="ds-date" type="date" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ds-email">Email (error state)</Label>
              <Input
                id="ds-email"
                type="email"
                defaultValue="maria@"
                aria-invalid="true"
                aria-describedby="ds-email-error"
              />
              <p id="ds-email-error" className="text-xs text-destructive-text">
                Enter a complete email address.
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ds-disabled">Disabled</Label>
              <Input id="ds-disabled" disabled defaultValue="Not editable" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <ValidatedFormDemo />
          </CardContent>
        </Card>
      </Section>

      <Section id="cards" title="Cards">
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>Bookings today</CardTitle>
              <CardDescription>Across all services</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold tracking-tight">24</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Revenue this week</CardTitle>
              <CardDescription>Paid bookings only</CardDescription>
              <CardAction>
                <Badge variant="success">+12%</Badge>
              </CardAction>
            </CardHeader>
            <CardContent>
              <p className="text-3xl font-semibold tracking-tight">₱48,200</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Next departure</CardTitle>
              <CardDescription>Island hopping tour</CardDescription>
            </CardHeader>
            <CardContent className="flex items-center gap-2 text-sm">
              <CalendarDays aria-hidden="true" className="size-4 text-muted-foreground" />
              08:30 · 12 of 15 seats
            </CardContent>
            <CardFooter>
              <Button size="sm" variant="outline">
                View manifest
              </Button>
            </CardFooter>
          </Card>
        </div>
      </Section>

      <Section id="badges" title="Badges">
        <div className="flex flex-wrap gap-2">
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="success">Paid</Badge>
          <Badge variant="warning">Pending</Badge>
          <Badge variant="info">Confirmed</Badge>
          <Badge variant="danger">Cancelled</Badge>
          <Badge variant="destructive">Destructive</Badge>
        </div>
      </Section>

      <Section id="table" title="Table">
        <Card className="py-0">
          <div className="overflow-x-auto">
            <Table>
              <TableCaption className="pb-4">Sample data, not real bookings.</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Reference</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead className="pr-6 text-right">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bookings.map((b) => (
                  <TableRow key={b.ref}>
                    <TableCell className="pl-6 font-medium">{b.ref}</TableCell>
                    <TableCell>{b.customer}</TableCell>
                    <TableCell>{b.service}</TableCell>
                    <TableCell className="pr-6 text-right">
                      <Badge variant={statusBadge[b.status]}>{b.status}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      </Section>

      <Section id="overlays" title="Dialogs and dropdown menus">
        <div className="flex flex-wrap gap-3">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="destructive">Cancel booking…</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Cancel booking BK-1043?</DialogTitle>
                <DialogDescription>
                  The customer will be notified. Refunds follow your cancellation policy.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Keep booking</Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button variant="destructive">Cancel booking</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                Account
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <DropdownMenuLabel>maria@example.com</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem>
                <User aria-hidden="true" />
                Profile
              </DropdownMenuItem>
              <DropdownMenuItem>
                <Settings aria-hidden="true" />
                Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive">
                <LogOut aria-hidden="true" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </Section>

      <Section id="tabs" title="Tabs">
        <Tabs defaultValue="upcoming" className="max-w-xl">
          <TabsList>
            <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
            <TabsTrigger value="past">Past</TabsTrigger>
            <TabsTrigger value="cancelled">Cancelled</TabsTrigger>
          </TabsList>
          <TabsContent value="upcoming">
            <Card>
              <CardContent className="text-sm">12 upcoming bookings this week.</CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="past">
            <Card>
              <CardContent className="text-sm">148 completed bookings.</CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="cancelled">
            <Card>
              <CardContent className="text-sm">3 cancelled bookings.</CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </Section>

      <Section id="alerts" title="Alerts">
        <div className="grid gap-3 md:grid-cols-2">
          <Alert role="status">
            <Info aria-hidden="true" />
            <AlertTitle>Default</AlertTitle>
            <AlertDescription>Neutral information on a card surface.</AlertDescription>
          </Alert>
          <Alert variant="info" role="status">
            <Info aria-hidden="true" />
            <AlertTitle>Info</AlertTitle>
            <AlertDescription>Your payout schedule changes next month.</AlertDescription>
          </Alert>
          <Alert variant="success" role="status">
            <CircleCheck aria-hidden="true" />
            <AlertTitle>Success</AlertTitle>
            <AlertDescription>Payment received for BK-1045.</AlertDescription>
          </Alert>
          <Alert variant="warning" role="status">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>Warning</AlertTitle>
            <AlertDescription>BK-1043 is waiting for payment.</AlertDescription>
          </Alert>
          <Alert variant="destructive" role="status">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>Destructive</AlertTitle>
            <AlertDescription>The booking could not be saved. Try again.</AlertDescription>
          </Alert>
        </div>
      </Section>
    </main>
  );
}
