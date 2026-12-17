import { monthlyPayment } from './finance.ts'

export type LoanProductId =
  | 'personal'
  | 'home'
  | 'business'
  | 'gold'
  | 'vehicle'
  | 'education'
  | 'salary'
  | 'property'
  | 'emergency'

export type LoanProduct = {
  id: LoanProductId
  name: string
  tagline: string
  description: string
  rateMin: number
  rateMax: number
  amountMin: number
  amountMax: number
  tenureMin: number
  tenureMax: number
  processingFeePct: number
  collateral: string
  turnaround: string
  bestFor: string
  highlights: string[]
}

/** Reference products tailored to common Indian retail and MSME lending needs. */
export const LOAN_PRODUCTS: LoanProduct[] = [
  {
    id: 'personal',
    name: 'Personal loan',
    tagline: 'Life happens. Cash keeps up.',
    description:
      'Unsecured financing for weddings, medical needs, travel or debt consolidation with a fully digital journey.',
    rateMin: 10.5,
    rateMax: 18.5,
    amountMin: 50_000,
    amountMax: 2_000_000,
    tenureMin: 12,
    tenureMax: 60,
    processingFeePct: 1.5,
    collateral: 'Unsecured',
    turnaround: 'Same day, subject to verification',
    bestFor: 'Salaried professionals with a stable repayment history',
    highlights: ['No collateral', 'Flexible 1–5 year tenure', 'Part-prepayment allowed'],
  },
  {
    id: 'home',
    name: 'Home loan',
    tagline: 'Own the address you have been working for.',
    description:
      'Long-tenure secured lending for purchase, construction, extension or balance transfer of residential property.',
    rateMin: 8.25,
    rateMax: 10.75,
    amountMin: 500_000,
    amountMax: 30_000_000,
    tenureMin: 60,
    tenureMax: 360,
    processingFeePct: 0.5,
    collateral: 'Residential property',
    turnaround: '5–10 working days',
    bestFor: 'First-time buyers and balance-transfer customers',
    highlights: ['Up to 30-year tenure', 'Tax benefits under applicable law', 'Joint applicant friendly'],
  },
  {
    id: 'business',
    name: 'Business loan',
    tagline: 'Working capital that moves at your speed.',
    description:
      'Collateral-light growth capital for MSMEs, traders and service businesses with GST-linked assessment.',
    rateMin: 12.0,
    rateMax: 22.0,
    amountMin: 100_000,
    amountMax: 7_500_000,
    tenureMin: 12,
    tenureMax: 84,
    processingFeePct: 2.0,
    collateral: 'Unsecured or partially secured',
    turnaround: '3–7 working days',
    bestFor: 'GST-registered proprietors, partnerships and private limited firms',
    highlights: ['GST and bank-statement underwriting', 'Bullet or EMI structures', 'Working-capital top-ups'],
  },
  {
    id: 'gold',
    name: 'Gold loan',
    tagline: 'Release value from what you already own.',
    description:
      'Secured, fast-disbursal loans against household gold, with transparent valuation and in-branch custody.',
    rateMin: 9.5,
    rateMax: 15.0,
    amountMin: 25_000,
    amountMax: 5_000_000,
    tenureMin: 3,
    tenureMax: 24,
    processingFeePct: 0.75,
    collateral: 'Gold ornaments',
    turnaround: 'Within 60 minutes',
    bestFor: 'Customers who need short-term liquidity without liquidating savings',
    highlights: ['Same-day disbursal', 'Interest-only options', 'Insured custody'],
  },
  {
    id: 'vehicle',
    name: 'Two-wheeler & car loan',
    tagline: 'Your next ride, on your terms.',
    description:
      'Secured vehicle financing with on-road funding, flexible down payment and dealer-led documentation.',
    rateMin: 9.25,
    rateMax: 16.0,
    amountMin: 40_000,
    amountMax: 4_000_000,
    tenureMin: 12,
    tenureMax: 84,
    processingFeePct: 1.0,
    collateral: 'Vehicle hypothecation',
    turnaround: '1–3 working days',
    bestFor: 'Salaried and self-employed customers buying new or used vehicles',
    highlights: ['Up to 100% on-road funding', 'New and used vehicles', 'Dealer coordination'],
  },
  {
    id: 'education',
    name: 'Education loan',
    tagline: 'Fund the qualification, not just the fee.',
    description:
      'Tuition, living and equipment costs for higher education in India or abroad, with a moratorium during study.',
    rateMin: 8.75,
    rateMax: 13.5,
    amountMin: 100_000,
    amountMax: 10_000_000,
    tenureMin: 24,
    tenureMax: 180,
    processingFeePct: 0.5,
    collateral: 'Unsecured up to ₹7.5 lakh; secured above',
    turnaround: '4–8 working days',
    bestFor: 'Students with an admission letter and a co-applicant',
    highlights: ['Moratorium during the course', 'Co-applicant friendly', 'Pre-approved institution list'],
  },
  {
    id: 'salary',
    name: 'Salary loan',
    tagline: 'Short-tenure credit against your next paycheque.',
    description:
      'Compact unsecured advance for salaried employees, sized to monthly take-home pay with a short repayment window.',
    rateMin: 14.0,
    rateMax: 24.0,
    amountMin: 10_000,
    amountMax: 500_000,
    tenureMin: 3,
    tenureMax: 36,
    processingFeePct: 2.0,
    collateral: 'Unsecured; salary slip verification',
    turnaround: 'Same day to 2 working days',
    bestFor: 'Salaried employees with at least 6 months in current employment',
    highlights: ['Small tickets', 'Quick verification', 'Salary-linked repayment'],
  },
  {
    id: 'property',
    name: 'Property loan',
    tagline: 'Unlock the value of property you already own.',
    description:
      'Secured lending against residential or commercial property for construction, renovation, purchase or business needs.',
    rateMin: 9.0,
    rateMax: 13.0,
    amountMin: 500_000,
    amountMax: 50_000_000,
    tenureMin: 24,
    tenureMax: 240,
    processingFeePct: 0.75,
    collateral: 'Residential or commercial property',
    turnaround: '7-12 working days',
    bestFor: 'Property owners needing large, long-tenure secured finance',
    highlights: ['High ticket size', 'Long tenure', 'Legal verification included'],
  },
  {
    id: 'emergency',
    name: 'Emergency loan',
    tagline: 'Fast funds when timing matters most.',
    description:
      'Short-tenure unsecured credit for urgent medical, repair, or family needs with simplified documentation and quick review.',
    rateMin: 12.0,
    rateMax: 24.0,
    amountMin: 10_000,
    amountMax: 500_000,
    tenureMin: 3,
    tenureMax: 24,
    processingFeePct: 1.0,
    collateral: 'Unsecured',
    turnaround: 'Same day to 24 hours',
    bestFor: 'Customers facing urgent, time-sensitive expenses',
    highlights: ['Fast turnaround', 'Simple documentation', 'Short tenure'],
  },
]

export function getLoanProduct(id: string): LoanProduct | null {
  return LOAN_PRODUCTS.find((product) => product.id === id) ?? null
}

export type EmiBreakdown = {
  principal: number
  annualRate: number
  months: number
  emi: number
  totalInterest: number
  totalPayable: number
}

function money(value: number): number {
  return Math.round(value * 100) / 100
}

/** EMI plus lifetime interest for a reducing-balance loan. */
export function emiBreakdown(principal: number, annualRate: number, months: number): EmiBreakdown {
  const safePrincipal = Math.max(0, Number.isFinite(principal) ? principal : 0)
  const safeRate = Math.max(0, Number.isFinite(annualRate) ? annualRate : 0)
  const safeMonths = Math.max(0, Math.round(Number.isFinite(months) ? months : 0))
  const emi = safeMonths > 0 ? monthlyPayment(safePrincipal, safeRate, safeMonths) : 0
  const totalPayable = money(emi * safeMonths)
  return {
    principal: money(safePrincipal),
    annualRate: safeRate,
    months: safeMonths,
    emi: money(emi),
    totalInterest: money(Math.max(0, totalPayable - safePrincipal)),
    totalPayable,
  }
}

export type AffordabilityInput = {
  monthlyIncome: number
  existingEmi?: number
  annualRate: number
  months: number
  foir?: number
}

export type Affordability = {
  maxEmi: number
  maxPrincipal: number
  foir: number
  usedEmi: number
}

/**
 * Rough eligibility using a Fixed Obligation to Income Ratio (FOIR). Indian
 * retail lenders typically cap total EMIs between 40% and 55% of income.
 */
export function estimateAffordability({
  monthlyIncome,
  existingEmi = 0,
  annualRate,
  months,
  foir = 0.5,
}: AffordabilityInput): Affordability {
  const income = Math.max(0, Number.isFinite(monthlyIncome) ? monthlyIncome : 0)
  const existing = Math.max(0, Number.isFinite(existingEmi) ? existingEmi : 0)
  const ratio = Math.min(0.75, Math.max(0.1, Number.isFinite(foir) ? foir : 0.5))
  const maxEmi = Math.max(0, income * ratio - existing)
  const safeMonths = Math.max(0, Math.round(months))
  const rate = Math.max(0, annualRate) / 1200
  const maxPrincipal =
    safeMonths <= 0 || maxEmi <= 0
      ? 0
      : rate === 0
        ? maxEmi * safeMonths
        : maxEmi * ((1 - Math.pow(1 + rate, -safeMonths)) / rate)

  return {
    maxEmi: money(maxEmi),
    maxPrincipal: money(maxPrincipal),
    foir: ratio * 100,
    usedEmi: money(existing),
  }
}

export type AmortizationRow = {
  month: number
  openingBalance: number
  emi: number
  interest: number
  principal: number
  closingBalance: number
}

/** Reducing-balance amortisation schedule, rounded to paise for display. */
export function amortizationSchedule(
  principal: number,
  annualRate: number,
  months: number,
): AmortizationRow[] {
  const safePrincipal = Math.max(0, Number.isFinite(principal) ? principal : 0)
  const safeMonths = Math.max(0, Math.round(Number.isFinite(months) ? months : 0))
  if (safePrincipal <= 0 || safeMonths <= 0) return []

  const rate = Math.max(0, Number.isFinite(annualRate) ? annualRate : 0) / 1200
  const emi = monthlyPayment(safePrincipal, annualRate, safeMonths)
  const rows: AmortizationRow[] = []
  let balance = safePrincipal

  for (let month = 1; month <= safeMonths; month += 1) {
    const interest = balance * rate
    let principalPart = emi - interest
    let payment = emi
    if (month === safeMonths || principalPart > balance) {
      principalPart = balance
      payment = balance + interest
    }
    const closingBalance = Math.max(0, balance - principalPart)
    rows.push({
      month,
      openingBalance: money(balance),
      emi: money(payment),
      interest: money(interest),
      principal: money(principalPart),
      closingBalance: money(closingBalance),
    })
    balance = closingBalance
  }

  return rows
}

export type CreditBand = {
  label: string
  tone: 'excellent' | 'good' | 'fair' | 'poor' | 'unknown'
  min: number
  max: number
  description: string
}

/** CIBIL-style banding; score is optional for new-to-credit borrowers. */
export function creditScoreBand(score: number | null | undefined): CreditBand {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return {
      label: 'New to credit',
      tone: 'unknown',
      min: 0,
      max: 0,
      description: 'No bureau score on file yet. Underwrite from cash flow and KYC.',
    }
  }
  if (score >= 750) {
    return { label: 'Excellent', tone: 'excellent', min: 750, max: 900, description: 'Best pricing and fastest approvals.' }
  }
  if (score >= 700) {
    return { label: 'Good', tone: 'good', min: 700, max: 749, description: 'Competitive pricing with standard checks.' }
  }
  if (score >= 650) {
    return { label: 'Fair', tone: 'fair', min: 650, max: 699, description: 'Eligible with a closer affordability review.' }
  }
  return { label: 'Needs repair', tone: 'poor', min: 300, max: 649, description: 'Consider secured products or a co-applicant.' }
}
