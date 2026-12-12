'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './bookingWizard.module.css';
import { Bike, Bus, Car, CarFront, Plane, Sailboat, Truck, type LucideIcon } from 'lucide-react';
import Select from '../GlassSelect';
import gsap from 'gsap';
import AnimatedNumber from '../motion/AnimatedNumber';
import { zonedIso } from './BookingRescheduler';
import { includes } from '../../(site)/included';

/* One guided booking flow, one question at a time. Used by the Workspace (walk-ins) and Master (new booking).
   It only shows what exists in the catalogue: real prices, real durations and real free times. */

export type WizardRule = { id: string; resourceId: string; serviceId: string; serviceName: string; addonIds: string[]; addons: { serviceId: string; name: string }[]; availableAddons?: { serviceId: string; name: string }[]; version: number; durationMinutes: number };
// wasCents (website) or nowPriceCents (dashboard): a service on sale; the price charged is the sale price (error404 #149).
export type WizardService = { id: string; name: string; kind: string; priceCents?: number | null; archived?: boolean; wasCents?: number; nowPriceCents?: number | null; bookingGroup?: string; summary?: string };
export type WizardTaxes = { rates: { rateBasisPoints: number; active: boolean }[]; settings: { rounding: string | null } } | null;
export type WizardAvailability = { timezone: string; durationMinutes: number; days: { date: string; starts: string[] }[] };
export type WizardCustomer = { id?: string; name: string; email: string; phone: string };
export type WizardBooking = {
  customer: WizardCustomer; rule: WizardRule; startIso: string; localStart: string; addonIds: string[]; notes: string; serviceAddress: string; couponCode: string; upgradeFrom: string;
  /** Staff only (error404 #176): a service not in the list (booked by name, no bay held) and a price instead of the listed one. */
  customService?: string; customPriceCents?: number;
  deposit?: { method: 'card' | 'cash'; sourceId?: string };
};
/* Customer-facing extras: a phone check for returning customers, and a deposit step with a card form. */
export type WizardDeposit = {
  /** True while online card payment is not set up: only "pay on the day" is offered. */
  onlineOff?: boolean;
  // Draws the card form; call register(fn) with a function that turns the typed card into a single-use token (or null when not ready).
  renderCard: (register: (tokenize: (() => Promise<string>) | null) => void, amountCents: number) => React.ReactNode;
};
export type WizardPhoneCheck = { start: (phone: string) => Promise<void>; check: (phone: string, code: string) => Promise<WizardCustomer[]> };
export type WizardDone = { title: string; lines: string[] };
/** An upgrade offer set in the dashboard: packages are named without the vehicle (see parseName). */
export type WizardUpsell = { fromPack: string; toPack: string; pitch: string; perks: string[]; discountPercent?: number; discountCents?: number };
export type WizardProps = {
  loadOptions: () => Promise<{ rules: WizardRule[] }>;
  loadServices: () => Promise<WizardService[]>;
  loadTaxes: () => Promise<WizardTaxes>;
  loadAvailability: (rule: WizardRule, fromDay: string, days: number) => Promise<WizardAvailability>;
  /** Administrators can step back to earlier months to enter a booking that already happened. */
  allowPast?: boolean;
  submit: (booking: WizardBooking) => Promise<void>;
  /** Search by email (or by phone when no email is typed). */
  findCustomers?: (query: string) => Promise<WizardCustomer[]>;
  timezone: string;
  phoneCheck?: WizardPhoneCheck;
  deposit?: WizardDeposit;
  /** Checks a coupon code against the main service and the subtotal; resolves with what it takes off, or throws the reason it cannot be used. */
  /** Staff booking: show the coupon box (the code is checked when the booking is made). */
  allowCoupon?: boolean;
  /** The customer chose where to book on an earlier screen (counted in the step numbers); this adds Back on the first step. */
  extraSteps?: number;
  onBack?: () => void;
  /** The shop's name and address, shown under "In the shop". */
  shopAddress?: string;
  /** The chosen location, shown in the booking summary. */
  locationLabel?: string;
  checkCoupon?: (code: string, serviceId: string, subtotalCents: number) => Promise<{ code: string; discountCents: number }>;
  /** Wording for the final screen; staff see a default that mentions taking payment later. */
  doneNote?: (b: { name: string; pack: string; when: string; deposit?: 'card' | 'cash' }) => WizardDone;
  /** 'customer' speaks to the person booking ("you") instead of to staff booking for someone ("them"). */
  audience?: 'staff' | 'customer';
  /** The website's service categories (set in the dashboard): when given with the customer wording, step one lists them instead of the built-in groups. */
  categories?: { list: { key: string; title: string }[]; of: (serviceId: string) => string };
  /** A signed-in customer's saved details: their name, email and phone fill in, and their saved addresses are offered for mobile and valet jobs. */
  /** Arrive from a Book now button on the website: the package (or just the kind of service) is already chosen, so the steps start at Where. */
  preselect?: { serviceId?: string; category?: string };
  prefill?: { name: string; email: string; phone: string; addresses: { id: string; label: string; address: string; isDefault: boolean }[] };
  /** Switched-on upgrade offers: after a package is chosen, the bigger one for the same vehicle is suggested with its extra cost. */
  upsells?: WizardUpsell[];
  /** Online booking: whether mobile work and valet pick-up and drop-off are offered (switched in the dashboard, error404 #175). */
  places?: { mobile: boolean; valet: boolean };
  /** Staff booking (error404 #176): book without an email, a custom service, or a custom price. */
  staffExtras?: boolean;
};

const VEHICLE = /^(hatchback|sedan|suv|pickup|van|2 wheeler|aircraft (?:small|medium|large)|boat (?:small|medium|large))\s*-\s*(.+)$/i;
export function parseName(name: string) {
  const m = VEHICLE.exec(name.trim());
  if (!m) return { vehicle: '', pack: name.trim() };
  const v = m[1].toLowerCase();
  return { vehicle: v === 'suv' ? 'SUV' : v.replace(/\b\w/g, (c) => c.toUpperCase()), pack: m[2].trim() };
}
// Same order as the website: 2 Wheeler, the four-wheelers by size, then aircraft and boats.
const VEHICLE_ORDER = ['2 Wheeler', 'Hatchback', 'Sedan', 'SUV', 'Pickup', 'Van', 'Aircraft Small', 'Aircraft Medium', 'Aircraft Large', 'Boat Small', 'Boat Medium', 'Boat Large'];
const CARS = ['Hatchback', 'Sedan', 'SUV', 'Pickup', 'Van'];
// The picture on each vehicle tile (owner, error404 #159); the size (Small, Medium, Large) is the word under it.
function vehicleIcon(v: string): LucideIcon {
  const n = v.toLowerCase();
  if (n.includes('aircraft')) return Plane;
  if (n.includes('boat')) return Sailboat;
  if (n.includes('wheel') || n.includes('motor')) return Bike;
  if (n.includes('pickup')) return Truck;
  if (n.includes('van')) return Bus;
  if (n.includes('suv')) return CarFront;
  return Car;
}
const byVehicleOrder = (a: string, b: string) => (VEHICLE_ORDER.indexOf(a) + 1 || 99) - (VEHICLE_ORDER.indexOf(b) + 1 || 99);
const GROUPS = ['Detailing', 'Ceramic coating', 'Paint protection film', 'Window tinting'] as const;
const GROUP_HELP: Record<string, string> = {
  Detailing: 'Washes, interior and full-body detailing', 'Ceramic coating': 'Shield, Fortress, 3 Stage Paint Correction and Armour Up', 'Paint protection film': 'Clear film that guards the paint', 'Window tinting': 'Single window, 4-window and full 5-window tint',
};
// The ceramic packages (Shield, Fortress, 3 Stage Paint Correction, Armour Up) all belong to Ceramic coating.
function groupOf(pack: string) {
  if (/ppf/i.test(pack)) return 'Paint protection film';
  if (/tint|\bwindow\b/i.test(pack)) return 'Window tinting'; // "Full 5 Window Premium Package" has no "tint" in its name
  if (/ceramic|shield|fortress|armou?r up|paint correction/i.test(pack)) return 'Ceramic coating';
  return 'Detailing';
}
function span(total: number) {
  if (total < 60) return `${total} min`;
  if (total < 1440) { const h = Math.floor(total / 60), r = total % 60; return `${h} hr${h === 1 ? '' : 's'}${r ? ` ${r} min` : ''}`; }
  const d = Math.floor(total / 1440), h = Math.floor((total % 1440) / 60);
  return `${d} day${d === 1 ? '' : 's'}${h ? ` ${h} hr${h === 1 ? '' : 's'}` : ''}`;
}
const money = (cents: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(cents / 100);
function taxOn(subtotal: number, taxes: WizardTaxes) {
  if (!taxes) return 0;
  return taxes.rates.filter((r) => r.active).reduce((sum, r) => {
    const num = subtotal * r.rateBasisPoints; let q = Math.floor(num / 10000); const rem = num % 10000;
    if (taxes.settings.rounding === 'down') q += 0; else if (taxes.settings.rounding === 'half_even') q += rem > 5000 || (rem === 5000 && q % 2 === 1) ? 1 : 0; else q += rem >= 5000 ? 1 : 0;
    return sum + q;
  }, 0);
}
// Clock time in the shop's own time zone for an exact moment.
function zoned(iso: string, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
const slotLabel = (iso: string, tz: string) => new Date(iso).toLocaleTimeString('en-CA', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

type Where = 'shop' | 'mobile' | 'valet';
const CUSTOM = 'Custom service';
const CUSTOM_ID = '__custom';
// "120", "120.50" or "$1,200" as cents; null when blank or not a price.
const toCents = (v: string) => { const t = v.replace(/[$,\s]/g, ''); return /^\d{1,6}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null; };

export default function BookingWizard(p: WizardProps) {
  const [rules, setRules] = useState<WizardRule[] | null>(null);
  const [services, setServices] = useState<Map<string, WizardService>>(new Map());
  const [taxes, setTaxes] = useState<WizardTaxes>(null);
  const [loadError, setLoadError] = useState('');
  const [step, setStep] = useState(0);
  const [payMethod, setPayMethod] = useState<'card' | 'cash'>('card');
  const tokenizer = useRef<(() => Promise<string>) | null>(null);
  const [cardReady, setCardReady] = useState(false);
  const [phoneIn, setPhoneIn] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [welcomeBusy, setWelcomeBusy] = useState(false);
  const [welcomeNote, setWelcomeNote] = useState('');
  const [returning, setReturning] = useState<WizardCustomer[] | null>(null);
  const [doneInfo, setDoneInfo] = useState<WizardDone | null>(null);
  const [group, setGroup] = useState('');
  const [where, setWhere] = useState<Where>('shop');
  const [address, setAddress] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [car, setCar] = useState({ year: '', make: '', model: '' });
  // A customer booking on the website agrees to the terms before booking.
  const [agreed, setAgreed] = useState(false);
  const [ruleId, setRuleId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  // Staff extras (error404 #176): a custom service's name and time, a custom price, and booking a customer who gives no email.
  const [customName, setCustomName] = useState(''), [customPrice, setCustomPrice] = useState(''), [customLocal, setCustomLocal] = useState(''), [noEmail, setNoEmail] = useState(false);
  const today = new Date();
  const [month, setMonth] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [avail, setAvail] = useState<WizardAvailability | null>(null);
  const [availBusy, setAvailBusy] = useState(false);
  const [availError, setAvailError] = useState('');
  const [day, setDay] = useState('');
  const [start, setStart] = useState('');
  const [me, setMe] = useState<WizardCustomer>({ name: '', email: '', phone: '' });
  const [notes, setNotes] = useState('');
  const [coupon, setCoupon] = useState('');
  // The package the customer upgraded from with an offer; picking any package by hand clears it.
  const [upgradedFrom, setUpgradedFrom] = useState('');
  const [couponHit, setCouponHit] = useState<{ code: string; discount: number; subtotal: number } | null>(null), [couponMsg, setCouponMsg] = useState(''), [couponBusy, setCouponBusy] = useState(false);
  const [found, setFound] = useState<WizardCustomer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const topRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const prevStep = useRef(0);
  // The website asks like the dashboard (owner, error404 #158): service (detailing, ceramic, PPF, tint), vehicle type, package, extras,
  // then shop, mobile or valet, day and time, details and payment. Staff keep their order (where before the vehicle).
  const customerOrder = p.audience === 'customer';
  useEffect(() => { if (p.deposit?.onlineOff) setPayMethod('cash'); }, [p.deposit?.onlineOff]);
  const isCustom = group === CUSTOM;
  // The website asks where only while mobile or valet is switched on (error404 #175).
  const placeChoice = !p.places || p.places.mobile || p.places.valet;
  const steps = [...(p.phoneCheck ? ['Welcome'] : []), ...(isCustom ? ['Service', 'Where', 'Custom'] : customerOrder ? ['Service', 'Vehicle', 'Package', 'Extras', ...(placeChoice ? ['Where'] : [])] : ['Service', 'Where', 'Vehicle', 'Package', 'Extras']), 'Day & time', 'Details', ...(p.deposit ? ['Payment'] : [])];
  const name = steps[step];
  // Saved details fill in once, and never over something already typed.
  useEffect(() => {
    const pf = p.prefill;
    if (!pf) return;
    setMe((cur) => (cur.name || cur.email || cur.phone ? cur : { name: pf.name, email: pf.email, phone: pf.phone }));
    const d = pf.addresses.find((a) => a.isDefault) ?? pf.addresses[0];
    if (d) setAddress((cur) => cur || d.address);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.prefill]);

  useEffect(() => {
    let live = true;
    Promise.all([p.loadOptions(), p.loadServices(), p.loadTaxes().catch(() => null)])
      .then(([o, s, t]) => { if (!live) return; setRules(o.rules); setServices(new Map(s.map((x) => [x.id, x]))); setTaxes(t); })
      .catch((e) => live && setLoadError(e instanceof Error ? e.message : 'Booking choices could not be loaded.'));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { topRef.current?.focus(); }, [step, done]);
  // Each step slides in from the side you are heading towards (and back the other way when you go back).
  useEffect(() => {
    const dir = step >= prevStep.current ? 1 : -1, moved = step !== prevStep.current;
    prevStep.current = step;
    const panel = panelRef.current;
    if (!moved || !panel || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const tween = gsap.fromTo(Array.from(panel.children), { autoAlpha: 0, x: dir * 34 }, { autoAlpha: 1, x: 0, duration: 0.5, ease: 'power3.out', stagger: 0.05, clearProps: 'opacity,visibility,transform' });
    return () => { tween.kill(); };
  }, [step]);

  const cust = p.audience === 'customer';
  // Website categories (one per vehicle) only decide where a link from a website page starts; the steps group like the dashboard.
  const byCategory = false;
  const catKey = (r: WizardRule) => p.categories?.of(r.serviceId) || 'other';
  const baseRules = useMemo(() => (rules ?? []).filter((r) => r.addonIds.length === 0), [rules]);
  const parsed = useMemo(() => new Map(baseRules.map((r) => [r.id, parseName(r.serviceName)])), [baseRules]);
  const parsedOf = (r: WizardRule) => parsed.get(r.id) ?? { vehicle: '', pack: r.serviceName };
  const custGroups = useMemo(() => {
    const present = new Set(baseRules.map((r) => p.categories?.of(r.serviceId) || 'other'));
    const out = (p.categories?.list ?? []).filter((c) => present.has(c.key));
    return present.has('other') ? [...out, { key: 'other', title: 'More services' }] : out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseRules, p.categories]);
  // The category a package is booked under: the one chosen on the service (owner, error404 #166), else worked out from its name.
  const groupFor = useCallback((r: WizardRule) => services.get(r.serviceId)?.bookingGroup?.trim() || groupOf((parsed.get(r.id) ?? parseName(r.serviceName)).pack), [services, parsed]);
  // The four standard categories first, then any the owner named (e.g. "Tire services"), in the order first seen.
  const groups = useMemo(() => { const present = baseRules.map(groupFor); return [...GROUPS.filter((g) => present.includes(g)), ...[...new Set(present)].filter((g) => !(GROUPS as readonly string[]).includes(g))]; }, [baseRules, groupFor]);
  const inGroup = useMemo(() => baseRules.filter((r) => (byCategory ? (p.categories!.of(r.serviceId) || 'other') === group : groupFor(r) === group)), [baseRules, parsed, groupFor, group, byCategory, p.categories]);
  // Packages without a vehicle in their name (the ceramic packages, window tint) are for cars, so they open up the car types.
  const vehicles = useMemo(() => {
    if (byCategory) return [] as string[];
    const named = inGroup.map((r) => parsedOf(r).vehicle);
    return [...new Set([...named.filter(Boolean), ...(named.some((v) => !v) ? CARS : [])])].sort(byVehicleOrder);
  }, [inGroup, parsed, byCategory]);
  // Highest price first (owner, error404 #21); unpriced last.
  const packages = useMemo(() => (byCategory ? [...inGroup] : inGroup.filter((r) => { const v = parsedOf(r).vehicle; return !vehicle || (v ? v === vehicle : CARS.includes(vehicle)); }))
    .sort((a, b) => (services.get(b.serviceId)?.priceCents ?? -1) - (services.get(a.serviceId)?.priceCents ?? -1)), [inGroup, parsed, vehicle, byCategory, services]);
  const rule: WizardRule | undefined = isCustom ? { id: CUSTOM_ID, resourceId: '', serviceId: CUSTOM_ID, serviceName: customName.trim() || CUSTOM, addonIds: [], addons: [], version: 0, durationMinutes: 0 } : baseRules.find((r) => r.id === ruleId);
  const customCents = p.staffExtras ? toCents(customPrice) : null;
  // In a category the vehicle prefix is dropped when it is the category itself ("Sedan - Exterior Wash" under Sedan); aircraft, boats and film keep the whole name because the size or vehicle matters.
  const packName = (r: WizardRule) => (byCategory && ['aircraft', 'boat', 'ppf', 'other'].includes(catKey(r)) ? r.serviceName : parsedOf(r).pack);
  const extras = rule?.availableAddons ?? [];
  const vehicleFields = (
<div className={styles.fields}>
            <label className={styles.field}>Year (optional)<input inputMode="numeric" maxLength={4} value={car.year} onChange={(e) => setCar({ ...car, year: e.target.value.replace(/\D/g, '') })} /></label>
            <label className={styles.field}>Make (optional)<input value={car.make} onChange={(e) => setCar({ ...car, make: e.target.value })} placeholder="e.g. BMW" /></label>
            <label className={styles.field}>Model (optional)<input value={car.model} onChange={(e) => setCar({ ...car, model: e.target.value })} placeholder="e.g. 330i" /></label>
          </div>
  );
  const preApplied = useRef(false);
  useEffect(() => {
    const pre = p.preselect;
    if (preApplied.current || !pre || !rules) return;
    const hit = pre.serviceId ? baseRules.find((r) => r.serviceId === pre.serviceId) : undefined;
    // A website category: coating, film and tint are services of their own; every other category is a vehicle to detail.
    const fromCategory = pre.category ? ({ ceramic: 'Ceramic coating', ppf: 'Paint protection film', 'window-tint': 'Window tinting' } as Record<string, string>)[pre.category] ?? 'Detailing' : '';
    if (!hit && !(fromCategory && groups.includes(fromCategory))) return;
    preApplied.current = true;
    if (hit) { setGroup(groupFor(hit)); setVehicle(parsedOf(hit).vehicle); setRuleId(hit.id); }
    else setGroup(fromCategory);
    setStep(steps.indexOf(hit ? (customerOrder ? 'Extras' : 'Where') : 'Vehicle'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rules, baseRules, p.preselect]);
  const price = (id: string) => { const sv = services.get(id); return sv?.nowPriceCents ?? sv?.priceCents ?? null; };
  // The regular price of a service on sale, shown struck through next to the sale price.
  const was = (id: string) => { const sv = services.get(id); const now = price(id); const regular = sv?.wasCents ?? sv?.priceCents ?? null; return now !== null && regular !== null && regular > now ? regular : null; };
  const priceTag = (id: string, off = 0) => { const now = price(id); if (now === null) return 'Price not set'; const before = off > 0 ? now : was(id); return before !== null ? <><s className={styles.was}>{money(before)}</s> {money(now - off)}</> : money(now); };
  // A custom price (staff) replaces the listed price of the package.
  const mainPrice = rule ? customCents ?? price(rule.serviceId) : null;
  const subtotal = (mainPrice ?? 0) + picked.reduce((s, id) => s + (price(id) ?? 0), 0);
  const unpriced = !!rule && (mainPrice === null || picked.some((id) => price(id) === null));
  // A checked coupon comes off before tax, and only while the subtotal is the one it was checked against.
  const couponOff = couponHit && couponHit.subtotal === subtotal && couponHit.code === coupon.trim() ? couponHit.discount : 0;
  // The upgrade offer's discount (error404 #34) comes off the upgraded package when the customer took the offer; a coupon replaces it.
  const takenOffer = upgradedFrom && rule ? p.upsells?.find((u) => u.fromPack.trim().toLowerCase() === upgradedFrom.trim().toLowerCase() && u.toPack.trim().toLowerCase() === parsedOf(rule).pack.trim().toLowerCase()) : undefined;
  const offerOff = (u: WizardUpsell | undefined, packCents: number) => !u ? 0 : Math.min(packCents, u.discountPercent ? Math.round(packCents * u.discountPercent / 100) : u.discountCents ?? 0);
  const upgradeOff = couponOff || customCents !== null ? 0 : offerOff(takenOffer, rule ? price(rule.serviceId) ?? 0 : 0);
  const net = Math.max(0, subtotal - couponOff - upgradeOff);
  const tax = taxOn(net, taxes);
  const total = net + tax;
  // Paying online takes the whole total (owner decision 2026-11-06: pay in full online, or pay on the day; no deposit).
  const deposit = total;
  const tz = avail?.timezone || p.timezone;
  // The upgrade offer for the chosen package: the named bigger package for the same vehicle, if it exists and costs more.
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const offer = rule ? p.upsells?.find((u) => same(u.fromPack, parsedOf(rule).pack)) : undefined;
  const target = offer && rule ? baseRules.find((r) => same(parsedOf(r).pack, offer.toPack) && parsedOf(r).vehicle === parsedOf(rule).vehicle) : undefined;
  const offerSave = offer && target ? offerOff(offer, price(target.serviceId) ?? 0) : 0;
  const more = target && rule && price(target.serviceId) !== null && price(rule.serviceId) !== null ? (price(target.serviceId) as number) - (price(rule.serviceId) as number) - offerSave : null;
  const upgradeCard = () => (offer && target && more !== null && more > 0 ? (
    <aside className={styles.upsell} aria-label="Upgrade offer">
      <div className={styles.upsellHead}>
        <span><small>Upgrade to</small><strong>{packName(target)}</strong></span>
        <span className={styles.upsellMore}>+{money(more)}</span>
      </div>
      {offerSave > 0 && <p className={styles.upsellSave}>Save {money(offerSave)} when you upgrade now{offer.discountPercent ? ` (${offer.discountPercent}% off)` : ''}.</p>}
      {offer.pitch && <p>{offer.pitch}</p>}
      {offer.perks.length > 0 && <ul>{offer.perks.map((k) => <li key={k}>{k}</li>)}</ul>}
      <button type="button" className={styles.upsellBtn} onClick={() => { const from = parsedOf(rule!).pack; setRuleId(target.id); setUpgradedFrom(from); setPicked([]); setStart(''); setDay(''); }}>Upgrade for {money(more)} more</button>
    </aside>
  ) : null);

  const monthDays = new Date(month.y, month.m + 1, 0).getDate();
  const loadAvail = useCallback(async () => {
    if (!rule || isCustom) return;
    setAvailBusy(true); setAvailError('');
    try { setAvail(await p.loadAvailability(rule, ymd(month.y, month.m, 1), monthDays)); }
    catch (e) { setAvail(null); setAvailError(e instanceof Error ? e.message : 'Times could not be loaded.'); }
    finally { setAvailBusy(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rule, month.y, month.m, monthDays]);
  useEffect(() => { if (name === 'Day & time') void loadAvail(); }, [name, loadAvail]);

  const starts = useMemo(() => new Map((avail?.days ?? []).map((d) => [d.date, d.starts])), [avail]);
  const daySlots = starts.get(day) ?? [];

  const addressNeeded = where !== 'shop';
  const detailsOk = me.name.trim().length >= 2 && me.phone.replace(/\D/g, '').length >= 7 && (noEmail || /.+@.+\..+/.test(me.email.trim())) && (p.audience !== 'customer' || agreed);
  const stepOk = ({
    Welcome: true,
    Service: !!group,
    Where: !addressNeeded || address.trim().length >= 5,
    Vehicle: !vehicles.length || !!vehicle,
    Package: !!ruleId,
    Extras: true,
    Custom: customName.trim().length >= 2 && customCents !== null,
    'Day & time': !!start,
    Details: detailsOk,
    Payment: payMethod === 'cash' || cardReady,
  } as Record<string, boolean>)[name];

  function go(n: number) { setError(''); setStep(n); }
  async function lookup() {
    if (!p.findCustomers) return;
    setError('');
    try { setFound(await p.findCustomers((noEmail ? '' : me.email.trim()) || me.phone)); } catch (e) { setError(e instanceof Error ? e.message : 'Search failed.'); }
  }
  async function save() {
    if (!rule) return;
    setBusy(true); setError('');
    const lines = [
      `Vehicle: ${[vehicle, [car.year, car.make, car.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'not given'}`,
      `Service place: ${where === 'shop' ? 'In the shop' : where === 'mobile' ? `We go to the customer: ${address.trim()}` : `Valet pick-up and drop-off: ${address.trim()}`}`,
      ...(notes.trim() ? [`Notes: ${notes.trim()}`] : []),
    ];
    const z = zoned(start, tz);
    try {
      let deposit: WizardBooking['deposit'];
      if (p.deposit) {
        if (payMethod === 'card') {
          if (!tokenizer.current) throw new Error('The card form is not ready yet.');
          deposit = { method: 'card', sourceId: await tokenizer.current() };
        } else deposit = { method: 'cash' };
      }
      await p.submit({ customer: { ...me, name: me.name.trim(), email: noEmail ? '' : me.email.trim(), phone: me.phone.trim() }, rule, startIso: start, ...(isCustom ? { customService: customName.trim() } : {}), ...(customCents !== null ? { customPriceCents: customCents } : {}), localStart: `${z.date}T${z.time}`, addonIds: picked, notes: lines.join('\n'), serviceAddress: where === 'shop' ? '' : address.trim(), couponCode: coupon.trim(), upgradeFrom: upgradeOff > 0 ? upgradedFrom : '', deposit });
      const when = `${new Date(`${z.date}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })} at ${slotLabel(start, tz)}`;
      setDoneInfo(p.doneNote ? p.doneNote({ name: me.name.trim(), pack: packName(rule), when, deposit: deposit?.method }) : null);
      setDone(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'The booking could not be saved.'); }
    finally { setBusy(false); }
  }
  function again() {
    setDone(false); setStep(0); setGroup(''); setWhere('shop'); setAddress(''); setVehicle(''); setCar({ year: '', make: '', model: '' }); setRuleId(''); setUpgradedFrom(''); setPicked([]); setDay(''); setStart(''); setMe({ name: '', email: '', phone: '' }); setNotes(''); setFound(null); setDoneInfo(null); setPayMethod('card'); setCardReady(false); setAgreed(false); setCode(''); setCodeSent(false); setReturning(null); setCustomName(''); setCustomPrice(''); setCustomLocal(''); setNoEmail(false);
  }

  async function sendCode() {
    if (!p.phoneCheck) return;
    setWelcomeBusy(true); setWelcomeNote('');
    try { await p.phoneCheck.start(phoneIn); setCodeSent(true); setWelcomeNote('We sent a code by text message. It is good for 10 minutes.'); }
    catch (e) { setWelcomeNote(e instanceof Error ? e.message : 'The code could not be sent.'); }
    finally { setWelcomeBusy(false); }
  }
  async function verifyCode() {
    if (!p.phoneCheck) return;
    setWelcomeBusy(true); setWelcomeNote('');
    try { const list = await p.phoneCheck.check(phoneIn, code); setReturning(list); if (!list.length) setWelcomeNote('We could not find saved details for that number. You can continue as a new customer.'); }
    catch (e) { setWelcomeNote(e instanceof Error ? e.message : 'That code did not work.'); }
    finally { setWelcomeBusy(false); }
  }

  if (loadError) return <p role="alert" className={styles.err}>{loadError}</p>;
  if (!rules) return <p role="status" className={styles.help}>Loading…</p>;
  if (!baseRules.length) return <section className={styles.panel}><h2 className={styles.title}>No services are ready to book</h2><p className={styles.help}>Set up a service, its time and an opening time first (Setup → Services, then Bookings → Opening times).</p></section>;

  if (done) {
    const z = zoned(start, tz);
    return (
      <section className={`${styles.panel} ${styles.done}`} aria-live="polite">
        <h2 ref={topRef} tabIndex={-1} className={styles.title}>{doneInfo?.title ?? 'Booking saved'}</h2>
        {doneInfo ? doneInfo.lines.map((l, i) => <p key={i} className={styles.help}>{l}</p>) : <>
          <p className={styles.help}>{packName(rule!)} for {me.name} on {new Date(`${z.date}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })} at {slotLabel(start, tz)}.</p>
          <p className={styles.help}>The time is held. Nothing has been paid yet; take the deposit or payment from the booking&rsquo;s payment page.</p></>}
        <button type="button" className={styles.next} onClick={again}>Book another</button>
      </section>
    );
  }

  const firstDow = new Date(month.y, month.m, 1).getDay();
  const todayStr = ymd(today.getFullYear(), today.getMonth(), today.getDate());
  const isCurrentMonth = month.y === today.getFullYear() && month.m === today.getMonth();

  return (
    <div className={styles.wiz}>
      <div className={styles.top}>
        <p className={styles.kicker}>Step {step + 1 + (p.extraSteps ?? 0)} of {steps.length + (p.extraSteps ?? 0)} · {name}</p>
        <div className={styles.bar} aria-hidden="true">{[...Array(p.extraSteps ?? 0).keys()].map((i) => <i key={'x' + i} className={styles.on} />)}{steps.map((_, i) => <i key={i} className={i <= step ? styles.on : ''} />)}</div>
      </div>
      <div className={styles.layout}>
      <section ref={panelRef} className={styles.panel}>
        {name === 'Welcome' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>Have you booked with us before?</h2>
          <p className={styles.help}>Enter your mobile number and we will text you a code. If we know you, your details fill in for you. New here? Skip this.</p>
          <div className={styles.fields}>
            <label className={styles.field}>Mobile number<input type="tel" value={phoneIn} onChange={(e) => setPhoneIn(e.target.value)} autoComplete="tel" placeholder="+1 705 555 0123" /></label>
            {codeSent && !returning && <label className={styles.field}>The code we texted you<input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></label>}
          </div>
          {welcomeNote && <p className={styles.help} role="status">{welcomeNote}</p>}
          <div className={styles.nav}>
            {!codeSent ? <button type="button" className={styles.back} disabled={welcomeBusy || phoneIn.replace(/\D/g, '').length < 7} onClick={() => void sendCode()}>{welcomeBusy ? 'Sending…' : 'Text me a code'}</button>
              : !returning ? <button type="button" className={styles.back} disabled={welcomeBusy || code.length !== 6} onClick={() => void verifyCode()}>{welcomeBusy ? 'Checking…' : 'Check the code'}</button> : <span />}
          </div>
          {returning && returning.length > 0 && <div className={styles.choices}>{returning.map((c) => (
            <button key={c.id} type="button" className={styles.choice} onClick={() => { setMe({ id: c.id, name: c.name, email: c.email, phone: c.phone }); go(step + 1); }}><span><strong>Yes, I&rsquo;m {c.name}</strong><small>{c.email || 'No email saved'}</small></span></button>
          ))}</div>}
        </>}
        {name === 'Payment' && p.deposit && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>How would you like to pay?</h2>
          <div className={styles.sum} aria-label="Total">
            <div className={styles.grand}><span>Total, tax included</span><span>{money(total)}</span></div>
          </div>
          <div className={`${styles.choices} ${styles.two}`}>
            {!p.deposit.onlineOff && <button type="button" className={styles.choice} aria-pressed={payMethod === 'card'} onClick={() => setPayMethod('card')}><span><strong>Pay online now</strong><small>The full {money(total)}, by card, securely through Square</small></span></button>}
            <button type="button" className={styles.choice} aria-pressed={payMethod === 'cash'} onClick={() => setPayMethod('cash')}><span><strong>Pay on the day</strong><small>Nothing is charged now. You pay when we do the work.</small></span></button>
          </div>
          {p.deposit.onlineOff && <p className={styles.help}>Online card payment is not available yet. You pay on the day.</p>}
          {payMethod === 'card' && !p.deposit.onlineOff && p.deposit.renderCard((fn) => { tokenizer.current = fn; setCardReady(!!fn); }, deposit)}
        </>}
        {name === 'Service' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>{cust ? 'What do you need done?' : 'What can we do for them?'}</h2>
          {byCategory ? <div className={`${styles.choices} ${styles.two}`}>{custGroups.map((g) => {
            const low = baseRules.filter((r) => (p.categories!.of(r.serviceId) || 'other') === g.key).map((r) => services.get(r.serviceId)?.priceCents).filter((x): x is number => typeof x === 'number' && x > 0);
            return <button key={g.key} type="button" className={styles.choice} aria-pressed={group === g.key} onClick={() => { setGroup(g.key); setVehicle(''); setRuleId(''); setPicked([]); }}><span><strong>{g.title}</strong>{low.length > 0 && <small>From {money(Math.min(...low))}</small>}</span></button>;
          })}</div>
          : <div className={styles.choices}>{groups.map((g) => (
            <button key={g} type="button" className={styles.choice} aria-pressed={group === g} onClick={() => { setGroup(g); setVehicle(''); setRuleId(''); setPicked([]); setCustomPrice(''); }}><span><strong>{g}</strong><small>{GROUP_HELP[g]}</small></span></button>
          ))}
            {p.staffExtras && <button type="button" className={styles.choice} aria-pressed={isCustom} onClick={() => { setGroup(CUSTOM); setVehicle(''); setRuleId(''); setPicked([]); setStart(''); setDay(''); setCustomPrice(''); }}><span><strong>{CUSTOM}</strong><small>Something not in the service list, at a price you set</small></span></button>}
          </div>}
        </>}
        {name === 'Where' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>{cust ? 'Where would you like the work done?' : 'Where will the work happen?'}</h2>
          <div className={`${styles.choices} ${styles.two}`}>
            {((cust ? [['shop', 'In the shop', p.shopAddress ? `You bring your vehicle to ${p.shopAddress}` : 'You bring your vehicle to us'], ['mobile', 'We come to you', 'Our team travels to your address'], ['valet', 'Pick-up and drop-off', 'We collect your vehicle and bring it back']] : [['shop', 'In the shop', 'The customer brings the vehicle in'], ['mobile', 'We come to them', 'Our team travels to the customer'], ['valet', 'Valet', 'We pick up and drop off the vehicle']]) as [Where, string, string][]).filter(([id]) => id === 'shop' || !p.places || p.places[id]).map(([id, t, h]) => (
              <button key={id} type="button" className={styles.choice} aria-pressed={where === id} onClick={() => setWhere(id)}><span><strong>{t}</strong><small>{h}</small></span></button>
            ))}
          </div>
          {addressNeeded && !!p.prefill?.addresses.length && <div className={styles.choices} aria-label="Your saved addresses">{p.prefill.addresses.map((a) => <button key={a.id} type="button" className={styles.choice} aria-pressed={address === a.address} onClick={() => setAddress(a.address)}><span><strong>{a.label}</strong><small>{a.address}</small></span></button>)}</div>}
          {addressNeeded && <label className={styles.field}>Address<input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" placeholder="Street, city" /></label>}
        </>}
        {name === 'Vehicle' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>{cust ? 'Tell us about your vehicle' : 'What are we working on?'}</h2>
          {vehicles.length > 0 && <div className={`${styles.choices} ${styles.tiles}`}>{vehicles.map((v) => (
            <button key={v} type="button" className={`${styles.choice} ${styles.tile}`} aria-pressed={vehicle === v} onClick={() => { setVehicle(v); setRuleId(''); setPicked([]); }}>{(() => { const Icon = vehicleIcon(v); return <Icon className={styles.tileIcon} size={30} strokeWidth={1.6} aria-hidden="true" />; })()}<strong>{v}</strong></button>
          ))}</div>}
          {vehicleFields}
        </>}
        {name === 'Package' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>Choose the package</h2>
          <div className={styles.choices}>{packages.map((r) => {
            // The same points as the website's service page (error404 #183, #184).
            const inc = includes(r.serviceName, services.get(r.serviceId)?.summary ?? '');
            const points = inc.list.length ? inc.list : inc.text ? [inc.text] : [];
            return (
            <button key={r.id} type="button" className={styles.choice} aria-pressed={ruleId === r.id} onClick={() => { setRuleId(r.id); setPicked([]); setStart(''); setDay(''); setCustomPrice(''); }}>
              <span><strong>{packName(r)}</strong><small>About {span(r.durationMinutes)}</small>
                {points.map((x) => <small key={x} className={inc.list.length ? styles.point : undefined}>{x}</small>)}</span>
              <span className={styles.price}>{priceTag(r.serviceId, r.id === rule?.id ? upgradeOff : 0)}</span>
            </button>
            );
          })}</div>
          {!packages.length && <p className={styles.help}>No packages for this choice yet.</p>}
          {p.staffExtras && rule && <label className={styles.field}>Custom price for this booking (optional)<input inputMode="decimal" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} placeholder={price(rule.serviceId) === null ? 'e.g. 150' : `Listed ${money(price(rule.serviceId) as number)}`} />
            <small className={styles.help}>{customPrice.trim() && customCents === null ? 'Type a price like 150 or 149.99.' : 'Leave empty to charge the listed price. Before tax.'}</small></label>}
          {customCents === null && upgradeCard()}
        </>}
        {name === 'Extras' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>Anything extra?</h2>
          <p className={styles.help}>Optional. You can skip this.</p>
          {upgradeCard()}
          <div className={`${styles.choices} ${styles.two}`}>{extras.map((a) => (
            <label key={a.serviceId} className={styles.check}>
              <input type="checkbox" checked={picked.includes(a.serviceId)} onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, a.serviceId] : cur.filter((x) => x !== a.serviceId)))} />
              <span>{a.name}</span>
              <span className={styles.price}>{price(a.serviceId) === null ? '' : `+${money(price(a.serviceId) as number)}`}</span>
            </label>
          ))}</div>
          {!extras.length && <p className={styles.help}>No extras for this package.</p>}
        </>}
        {name === 'Custom' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>Describe the custom service</h2>
          <p className={styles.help}>For work that is not in the service list. It is booked without holding a bay, so check the calendar is free when you pick the time.</p>
          <div className={styles.fields}>
            <label className={`${styles.field} ${styles.wide}`}>Service name<input value={customName} maxLength={120} onChange={(e) => setCustomName(e.target.value)} placeholder="e.g. Headlight restoration" /></label>
            <label className={`${styles.field} ${styles.half}`}>Price, before tax<input inputMode="decimal" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} placeholder="e.g. 150" /></label>
          </div>
          {customPrice.trim() && customCents === null && <p className={styles.help}>Type a price like 150 or 149.99.</p>}
          {vehicleFields}
        </>}
        {name === 'Day & time' && isCustom && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>Pick a day and time</h2>
          <label className={styles.field}>Date and time<input type="datetime-local" value={customLocal} onChange={(e) => { setCustomLocal(e.target.value); setStart(zonedIso(e.target.value, tz) ?? ''); }} /></label>
          <p className={styles.help}>Times are in the shop&rsquo;s time zone ({tz}).</p>
        </>}
        {name === 'Day & time' && !isCustom && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>Pick a day and time</h2>
          <div className={styles.calHead}>
            <button type="button" disabled={isCurrentMonth && !p.allowPast} onClick={() => { setMonth((c) => (c.m === 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m: c.m - 1 })); setDay(''); setStart(''); }} aria-label="Earlier month">‹</button>
            {p.allowPast
              ? <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span style={{ width: 156 }}><Select aria-label="Month" style={{ fontSize: 14.7 }} value={month.m} onChange={(e) => { setMonth((c) => ({ y: c.y, m: Number(e.target.value) })); setDay(''); setStart(''); }}>{Array.from({ length: 12 }, (_, m) => <option key={m} value={m}>{new Date(2000, m, 1).toLocaleDateString('en-CA', { month: 'long' })}</option>)}</Select></span>
                  <span style={{ width: 104 }}><Select aria-label="Year" style={{ fontSize: 14.7 }} value={month.y} onChange={(e) => { setMonth((c) => ({ y: Number(e.target.value), m: c.m })); setDay(''); setStart(''); }}>{Array.from({ length: today.getFullYear() + 2 - 2015 + 1 }, (_, i) => 2015 + i).map((y) => <option key={y} value={y}>{y}</option>)}</Select></span>
                </span>
              : <strong>{new Date(month.y, month.m, 1).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</strong>}
            <button type="button" onClick={() => { setMonth((c) => (c.m === 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m: c.m + 1 })); setDay(''); setStart(''); }} aria-label="Later month">›</button>
          </div>
          {availError && <p role="alert" className={styles.err}>{availError}</p>}
          <div className={styles.cal} aria-busy={availBusy}>
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className={styles.dow}>{d}</span>)}
            {Array.from({ length: firstDow }, (_, i) => <span key={'b' + i} />)}
            {Array.from({ length: monthDays }, (_, i) => {
              const d = ymd(month.y, month.m, i + 1); const n = starts.get(d)?.length ?? 0;
              return <button key={d} type="button" disabled={n === 0} aria-pressed={day === d} className={`${styles.day} ${d === todayStr ? styles.today : ''} ${n > 0 && n <= 3 ? styles.few : ''}`} onClick={() => { setDay(d); setStart(''); }} aria-label={`${d}, ${n} times free`}>{i + 1}</button>;
            })}
          </div>
          <p className={styles.help}>Greyed days have no free time. A yellow dot means only a few times are left.</p>
          {day && <><strong>Times on {new Date(`${day}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' })}</strong>
            <div className={styles.slots}>{daySlots.map((s) => <button key={s} type="button" className={styles.slot} aria-pressed={start === s} onClick={() => setStart(s)}>{slotLabel(s, tz)}</button>)}</div></>}
        </>}
        {name === 'Details' && <>
          <h2 ref={topRef} tabIndex={-1} className={styles.title}>{cust ? 'Almost done: your details' : 'Almost done: the customer\u2019s details'}</h2>
          {p.prefill && <p className={styles.help} role="status">Filled in from your account. Change anything that is not right for this booking.</p>}
          <div className={styles.fields}>
            <label className={`${styles.field} ${styles.wide}`}>Full name<input value={me.name} onChange={(e) => setMe({ ...me, name: e.target.value })} autoComplete="name" placeholder="Your full name" /></label>
            <label className={`${styles.field} ${styles.half}`}>Mobile number<input type="tel" value={me.phone} onChange={(e) => setMe({ ...me, phone: e.target.value })} autoComplete="tel" placeholder="+1 416 555 0123" /></label>
            <label className={`${styles.field} ${styles.half}`}>Email<input type="email" value={noEmail ? '' : me.email} disabled={noEmail} onChange={(e) => setMe({ ...me, email: e.target.value })} autoComplete="email" placeholder={noEmail ? 'No email' : 'you@example.com'} /></label>
            {p.staffExtras && <label className={`${styles.check} ${styles.wide}`}><input type="checkbox" checked={noEmail} onChange={(e) => { setNoEmail(e.target.checked); setFound(null); }} /><span>The customer won&rsquo;t give an email. They get no confirmation email and are found again by phone.</span></label>}
            {p.findCustomers && <div className={styles.wide}><button type="button" className={styles.back} disabled={me.email.trim().length < 3 && me.phone.replace(/\D/g, '').length < 4} onClick={() => void lookup()}>{me.email.trim() ? 'Find an existing customer by email' : 'Find an existing customer (type their email first)'}</button>
              {found && (found.length ? <div className={styles.choices} style={{ marginTop: 8 }}>{found.map((c) => <button key={c.id} type="button" className={styles.choice} onClick={() => { setMe({ id: c.id, name: c.name, email: c.email, phone: c.phone }); setFound(null); }}><span><strong>{c.name}</strong><small>{c.email || 'No email'} · {c.phone}</small></span></button>)}</div> : <p className={styles.help}>{me.email.trim() ? 'No customer with that email. A new customer will be added.' : 'No customer with that number.'}</p>)}</div>}
            {(p.deposit || p.allowCoupon) && !isCustom && <div className={`${styles.field} ${styles.wide}`}><label htmlFor="coupon-code">Coupon code (optional)</label>
              <div style={{ display: 'flex', gap: 8 }}><input id="coupon-code" value={coupon} maxLength={32} onChange={(e) => { setCoupon(e.target.value.toUpperCase()); setCouponMsg(''); }} autoComplete="off" placeholder="Have a coupon? Enter it here" />
                {p.checkCoupon && <button type="button" className={styles.back} disabled={couponBusy || !coupon.trim() || !rule} onClick={async () => {
                  setCouponBusy(true); setCouponMsg('');
                  try { const r = await p.checkCoupon!(coupon.trim(), rule!.serviceId, subtotal); setCouponHit({ code: coupon.trim(), discount: r.discountCents, subtotal }); setCouponMsg(`Coupon ${r.code} applied: ${money(r.discountCents)} off.`); }
                  catch (e) { setCouponHit(null); setCouponMsg(e instanceof Error ? e.message : 'That coupon could not be checked.'); }
                  finally { setCouponBusy(false); }
                }}>{couponBusy ? 'Checking…' : 'Apply'}</button>}</div>
              {couponMsg && <span role="status" className={styles.help}>{couponMsg}</span>}</div>}
            <label className={`${styles.field} ${styles.wide}`}>Notes (optional)<textarea rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything we should know?" /></label>
            {cust && <label className={`${styles.check} ${styles.wide}`}>
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required />
              <span>I agree with the <a href="/terms-conditions" target="_blank" rel="noopener noreferrer">terms &amp; conditions</a></span>
            </label>}
            {cust && !agreed && <p className={`${styles.help} ${styles.wide}`}>Tick the box to agree to the terms and conditions before you continue.</p>}
          </div>
          {rule && <div className={styles.sum} aria-label="Price summary">
            <div><span>{packName(rule)}</span><span>{customCents !== null ? money(customCents) : priceTag(rule.serviceId)}</span></div>
            {picked.map((id) => <div key={id}><span>{extras.find((a) => a.serviceId === id)?.name}</span><span>{price(id) === null ? '' : money(price(id) as number)}</span></div>)}
            {couponOff > 0 && <div><span>Coupon {couponHit?.code}</span><span>−{money(couponOff)}</span></div>}
            {upgradeOff > 0 && <div><span>Upgrade discount</span><span>−{money(upgradeOff)}</span></div>}
            <div><span>{taxLabel(taxes)}</span><span>{taxes ? money(tax) : 'Added on the invoice'}</span></div>
            <div className={styles.grand}><span>Total</span><span>{money(total)}</span></div>
            {unpriced && <p className={styles.help}>Some items have no price yet, so this total is not final.</p>}
          </div>}
        </>}
        {error && <p role="alert" className={styles.err}>{error}</p>}
        <div className={styles.nav}>
          {step > 0 ? <button type="button" className={styles.back} onClick={() => go(step - 1)} disabled={busy}>← Back</button> : p.onBack ? <button type="button" className={styles.back} onClick={p.onBack} disabled={busy}>← Back</button> : <span />}
          {subtotalNote(name, rule, taxes ? total : net, !!taxes)}
          {step < steps.length - 1
            ? <button type="button" className={styles.next} disabled={!stepOk} onClick={() => go(step + 1)}>{name === 'Welcome' ? 'I’m new, let’s start' : name === 'Extras' && !picked.length ? 'Skip' : 'Continue'} →</button>
            : <button type="button" className={styles.next} disabled={!stepOk || busy} onClick={() => void save()}>{busy ? (p.deposit && payMethod === 'card' ? 'Taking payment…' : 'Saving…') : p.deposit ? (payMethod === 'card' ? `Pay ${money(deposit)} and book` : 'Book now, pay on the day') : 'Save booking'}</button>}
        </div>
      </section>
      <aside className={styles.side} aria-label="Your booking so far">
        <h3>Your booking</h3>
        <dl>
          {p.locationLabel && <div><dt>Location</dt><dd>{p.locationLabel}</dd></div>}
          <div><dt>Service</dt><dd>{byCategory ? (custGroups.find((g) => g.key === group)?.title ?? 'Not chosen yet') : group || 'Not chosen yet'}</dd></div>
          {where !== 'shop' && <div><dt>Where</dt><dd>{where === 'mobile' ? (cust ? 'We come to you' : 'We come to them') : cust ? 'Pick-up and drop-off' : 'Valet'}</dd></div>}
          {vehicle && <div><dt>Vehicle</dt><dd>{vehicle}</dd></div>}
          <div><dt>Package</dt><dd>{rule ? packName(rule) : 'Not chosen yet'}</dd></div>
          {upgradeOff > 0 && <div><dt>Upgrade discount</dt><dd>−{money(upgradeOff)}</dd></div>}
          {picked.length > 0 && <div><dt>Extras</dt><dd>{picked.map((id) => extras.find((e) => e.serviceId === id)?.name).filter(Boolean).join(', ')}</dd></div>}
          {start && <div><dt>When</dt><dd>{new Date(zoned(start, tz).date + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' })} at {slotLabel(start, tz)}</dd></div>}
        </dl>
        {rule && <div className={styles.sideTotal}><span>{taxes ? 'Total with tax' : 'Subtotal'}</span><strong><AnimatedNumber text={money(taxes ? total : net)} duration={0.7} /></strong></div>}
      </aside>
      </div>
    </div>
  );
}

// "Tax (13%)": the active rates added together, as a percentage.
function taxLabel(taxes: WizardTaxes) {
  const bp = (taxes?.rates ?? []).filter((r) => r.active).reduce((s, r) => s + r.rateBasisPoints, 0);
  return bp ? `Tax (${Number((bp / 100).toFixed(3))}%)` : 'Tax';
}

// The same figure and words as the summary beside it, on every step (error404 #147).
function subtotalNote(name: string, rule: WizardRule | undefined, amount: number, withTax: boolean) {
  if (!rule || ['Welcome', 'Service', 'Vehicle'].includes(name)) return <span />;
  return <span className={styles.total}>{withTax ? 'Total with tax' : 'Subtotal'}<strong><AnimatedNumber text={money(amount)} duration={0.7} /></strong></span>;
}
