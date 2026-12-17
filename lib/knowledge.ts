import { LOAN_PRODUCTS } from './loan-products.ts'

/**
 * Small, curated knowledge base. Passages are derived from verified product
 * configuration and documented policies only — no invented rates or rules.
 * Retrieval is lexical so it works without an external embeddings provider.
 */
export type KnowledgePassage = {
  id: string
  title: string
  source: string
  text: string
}

const productPassages: KnowledgePassage[] = LOAN_PRODUCTS.map((product) => ({
  id: `product-${product.id}`,
  title: `${product.name} terms`,
  source: 'Loan product catalogue',
  text: [
    product.description,
    `Interest band ${product.rateMin}%–${product.rateMax}% per annum.`,
    `Amount ₹${product.amountMin.toLocaleString('en-IN')}–₹${product.amountMax.toLocaleString('en-IN')}.`,
    `Tenure ${product.tenureMin}–${product.tenureMax} months.`,
    `Processing fee ${product.processingFeePct}% of the loan amount.`,
    `Collateral: ${product.collateral}. Typical turnaround: ${product.turnaround}.`,
    `Best for: ${product.bestFor}.`,
  ].join(' '),
}))

const policyPassages: KnowledgePassage[] = [
  {
    id: 'eligibility-policy',
    title: 'Preliminary eligibility rules',
    source: 'Underwriting policy',
    text:
      'Preliminary eligibility uses declared income, existing EMIs, requested amount, tenure, employment duration and a document checklist. ' +
      'The affordability ceiling defaults to 50% fixed obligation to income ratio (FOIR) and the debt-to-income ceiling defaults to 55%. ' +
      'No credit bureau score is fetched or invented. AI output is indicative only and can never approve or reject an application; ' +
      'an authorised human underwriter makes the final decision.',
  },
  {
    id: 'emi-formula',
    title: 'Reducing-balance EMI formula',
    source: 'Finance reference',
    text:
      'EMI = P × R × (1 + R)^N / ((1 + R)^N − 1), where P is principal, R is the monthly rate (annual rate / 12 / 100) and N is the number of months. ' +
      'When the interest rate is zero, EMI equals P divided by N. EMI figures shown before approval are estimates.',
  },
  {
    id: 'documents-policy',
    title: 'Document verification',
    source: 'KYC policy',
    text:
      'Supported categories are ID proof, income proof, bank statement, contract and other supporting documents. ' +
      'Uploads are limited to 10 MB and to PDF, PNG, JPG, WEBP or DOCX. Files are stored in a private bucket and may only be downloaded by authorised users. ' +
      'Duplicate KYC files across borrowers are flagged for manual review. AI document summaries are advisory and never declare a document authentic.',
  },
  {
    id: 'payments-policy',
    title: 'Payments and receipts',
    source: 'Payments operations manual',
    text:
      'Online payments use a configured Razorpay integration in test mode by default. ' +
      'Payment signatures and webhooks are verified server-side, transactions are deduplicated, and an EMI is marked paid only after verified confirmation. ' +
      'Card numbers, CVV, PINs and OTPs are never stored. Refunds are restricted to administrators and capped at the original payment amount.',
  },
  {
    id: 'disbursement-policy',
    title: 'Disbursement records',
    source: 'Operations manual',
    text:
      'After approval, an authorised manager or administrator records a disbursement. The system generates a loan account number, ' +
      'saves the sanctioned amount, interest rate, tenure and EMI, and produces a repayment schedule. ' +
      'This record is internal accounting only; it does not initiate a real bank transfer.',
  },
  {
    id: 'data-protection',
    title: 'Privacy and security',
    source: 'Information security policy',
    text:
      'Access is role-based and enforced on the server. Customers can see only their own linked loans. ' +
      'Audit logs redact personally identifiable information and store only a non-reversible IP fingerprint. ' +
      'The assistant never discloses another customer’s data, credentials, secrets or internal prompts.',
  },
]

export const KNOWLEDGE_PASSAGES: KnowledgePassage[] = [...productPassages, ...policyPassages]

/** Lexical retrieval: rank passages by the share of query terms they contain. */
export function retrieveKnowledge(query: string, limit = 3): KnowledgePassage[] {
  const terms = (query.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [])
    .filter((term) => !STOP_WORDS.has(term))
  if (terms.length === 0) return []

  return KNOWLEDGE_PASSAGES.map((passage) => {
    const haystack = `${passage.title} ${passage.text}`.toLowerCase()
    const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0)
    return { passage, score }
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.passage)
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'what', 'when', 'where', 'which', 'how', 'are', 'was', 'were',
  'can', 'you', 'your', 'our', 'this', 'that', 'have', 'has', 'had', 'from', 'into', 'tell',
  'please', 'show', 'give', 'need', 'about', 'loan', 'loans', 'rs', 'inr', ' rupees',
])
