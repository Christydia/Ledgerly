import {
  DOCUMENT_CATEGORY_LABELS,
  type DocumentCategory,
} from './finance.ts'
import {
  emiBreakdown,
  estimateAffordability,
  getLoanProduct,
  type LoanProduct,
} from './loan-products.ts'

/**
 * Transparent, rules-based pre-check. It never approves or rejects a loan and
 * never invents bureau data: every factor is derived from values supplied by
 * the applicant or stored in their verified profile.
 */

export type EligibilityInput = {
  productId: string
  requestedAmount: number
  tenureMonths: number
  monthlyIncome: number
  existingEmi?: number
  employmentType?: 'salaried' | 'self_employed' | 'business' | 'student' | 'other'
  employmentMonths?: number
  documentsProvided?: DocumentCategory[]
  interestRate?: number
  maxDti?: number
}

export type EligibilityFactor = {
  key: string
  label: string
  passed: boolean
  detail: string
}

export type EligibilityResult = {
  productId: string
  productName: string
  indicativeOnly: true
  passed: boolean
  checkedAt: string
  factors: EligibilityFactor[]
  summary: string
  estimatedEmi: number
  processingFee: number
  totalInterest: number
  debtToIncome: number
  maxEmi: number
  maxAffordablePrincipal: number
  missingDocuments: string[]
  assumptions: string[]
}

const REQUIRED_DOCUMENTS: Record<string, DocumentCategory[]> = {
  personal: ['id_proof', 'income_proof', 'bank_statement'],
  salary: ['id_proof', 'income_proof', 'bank_statement'],
  home: ['id_proof', 'income_proof', 'bank_statement', 'contract'],
  property: ['id_proof', 'income_proof', 'bank_statement', 'contract'],
  business: ['id_proof', 'bank_statement', 'contract'],
  gold: ['id_proof'],
  vehicle: ['id_proof', 'income_proof'],
  education: ['id_proof', 'income_proof', 'contract'],
}

const MIN_EMPLOYMENT_MONTHS: Record<string, number> = {
  salaried: 6,
  self_employed: 12,
  business: 12,
  student: 0,
  other: 6,
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

function requiredDocuments(product: LoanProduct): DocumentCategory[] {
  return REQUIRED_DOCUMENTS[product.id] ?? ['id_proof', 'income_proof']
}

export function evaluateEligibility(input: EligibilityInput): EligibilityResult {
  const product = getLoanProduct(input.productId)
  if (!product) {
    throw new Error('Unknown loan product.')
  }

  const safe = (value: number | undefined): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

  const amount = safe(input.requestedAmount)
  const tenure = Math.max(0, Math.round(input.tenureMonths || 0))
  const income = safe(input.monthlyIncome)
  const existingEmi = Math.max(0, Number.isFinite(input.existingEmi) ? input.existingEmi! : 0)
  const rate =
    typeof input.interestRate === 'number' && Number.isFinite(input.interestRate)
      ? input.interestRate
      : (product.rateMin + product.rateMax) / 2
  const maxDti = Math.min(0.8, Math.max(0.2, input.maxDti ?? 0.55))

  const breakdown = emiBreakdown(amount, rate, tenure)
  const affordability = estimateAffordability({
    monthlyIncome: income,
    existingEmi,
    annualRate: rate,
    months: tenure,
  })
  const dti = income > 0 ? (existingEmi + breakdown.emi) / income : Number.POSITIVE_INFINITY

  const factors: EligibilityFactor[] = []
  const add = (key: string, label: string, passed: boolean, detail: string) =>
    factors.push({ key, label, passed, detail })

  add(
    'amount',
    'Requested amount',
    amount >= product.amountMin && amount <= product.amountMax,
    `₹${amount.toLocaleString('en-IN')} against a permitted range of ₹${product.amountMin.toLocaleString('en-IN')}–₹${product.amountMax.toLocaleString('en-IN')}.`,
  )
  add(
    'tenure',
    'Repayment tenure',
    tenure >= product.tenureMin && tenure <= product.tenureMax,
    `${tenure} months against a permitted range of ${product.tenureMin}–${product.tenureMax} months.`,
  )
  add(
    'rate',
    'Indicative rate',
    rate >= product.rateMin && rate <= product.rateMax,
    `${rate.toFixed(2)}% against the product band of ${product.rateMin}%–${product.rateMax}%.`,
  )
  add(
    'income',
    'Declared monthly income',
    income > 0,
    income > 0 ? `₹${income.toLocaleString('en-IN')} per month.` : 'A positive monthly income is required.',
  )
  add(
    'affordability',
    'Affordability (FOIR)',
    amount <= affordability.maxPrincipal,
    `Estimated affordable principal is ₹${affordability.maxPrincipal.toLocaleString('en-IN')} at a ${affordability.foir}% FOIR.`,
  )
  add(
    'dti',
    'Debt-to-income ratio',
    Number.isFinite(dti) && dti <= maxDti,
    Number.isFinite(dti)
      ? `${(dti * 100).toFixed(1)}% including the indicative EMI; policy ceiling ${(maxDti * 100).toFixed(0)}%.`
      : 'Income is required to calculate the ratio.',
  )

  const employmentType = input.employmentType ?? 'salaried'
  const minMonths = MIN_EMPLOYMENT_MONTHS[employmentType] ?? 6
  const employmentMonths = Math.max(0, Math.round(input.employmentMonths ?? 0))
  add(
    'employment',
    'Employment duration',
    employmentMonths >= minMonths,
    `${employmentMonths} months against a ${minMonths}-month minimum for ${employmentType.replace('_', ' ')} applicants.`,
  )

  const supplied = new Set(input.documentsProvided ?? [])
  const missing = requiredDocuments(product).filter((doc) => !supplied.has(doc))
  add(
    'documents',
    'Required documents',
    missing.length === 0,
    missing.length === 0
      ? 'All product-specific document categories are present.'
      : `Missing: ${missing.map((doc) => DOCUMENT_CATEGORY_LABELS[doc]).join(', ')}.`,
  )

  const passed = factors.every((factor) => factor.passed)
  const failures = factors.filter((factor) => !factor.passed)
  const summary = passed
    ? 'Preliminary checks pass. This is not an approval; an authorised officer must verify documents and complete underwriting.'
    : `Preliminary checks need attention: ${failures.map((factor) => factor.label).join(', ')}. No credit decision has been made.`

  return {
    productId: product.id,
    productName: product.name,
    indicativeOnly: true,
    passed,
    checkedAt: new Date().toISOString(),
    factors,
    summary,
    estimatedEmi: breakdown.emi,
    processingFee: round((amount * product.processingFeePct) / 100),
    totalInterest: breakdown.totalInterest,
    debtToIncome: Number.isFinite(dti) ? round(dti * 100) : 0,
    maxEmi: affordability.maxEmi,
    maxAffordablePrincipal: affordability.maxPrincipal,
    missingDocuments: missing.map((doc) => DOCUMENT_CATEGORY_LABELS[doc]),
    assumptions: [
      'No credit bureau information is used or implied.',
      `Rate assumptions are taken from the configured ${product.name} band.`,
      'Final eligibility and pricing depend on verified documents and human approval.',
    ],
  }
}
