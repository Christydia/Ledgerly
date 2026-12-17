import { NextResponse } from 'next/server'
import { canAccessLoan } from '@/lib/auth'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'
import { formatCurrency, formatDate, PAYMENT_METHOD_LABELS } from '@/lib/finance'

export const dynamic = 'force-dynamic'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function GET(request: Request, { params }: { params: Promise<{ paymentId: string }> }) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const { paymentId } = await params
  try {
    const id = Number(paymentId)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Invalid payment ID' }, { status: 400 })
    }

    const store = getStore()
    const receipt = store.getPaymentReceipt(id)
    if (!canAccessLoan(auth.session, receipt)) {
      return NextResponse.json({ error: 'You cannot access this receipt.' }, { status: 403 })
    }

    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'receipt.view',
      target: `payment:${id}`,
      detail: `Viewed receipt ${receipt.receiptNumber}.`,
      ipHash: requestFingerprint(request),
    })

    const url = new URL(request.url)
    if (url.searchParams.get('format') !== 'html') {
      return NextResponse.json(receipt)
    }

    const method = PAYMENT_METHOD_LABELS[receipt.method] ?? receipt.method
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(receipt.receiptNumber)} · Ledgerly</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 16px; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: #f4f6f4; color: #14231f; }
  .sheet { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #dbe3dc; border-radius: 16px; padding: 32px; }
  .brand { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #e3e9e3; padding-bottom: 16px; }
  .brand h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
  .brand p { margin: 2px 0 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.18em; color: #6b7a70; }
  .meta { text-align: right; font-size: 12px; color: #6b7a70; }
  .meta strong { display: block; color: #14231f; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  h2 { font-size: 14px; margin: 28px 0 12px; }
  dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 24px; margin: 0; }
  dt { font-size: 10px; text-transform: uppercase; letter-spacing: 0.12em; color: #6b7a70; }
  dd { margin: 3px 0 0; font-size: 13px; font-weight: 600; }
  .amount { grid-column: 1 / -1; padding: 16px; border-radius: 12px; background: #eef5ee; }
  .amount dd { font-size: 24px; color: #166534; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .note { margin-top: 24px; padding: 12px 16px; border-radius: 12px; background: #f7f8f7; font-size: 12px; color: #4b5a50; }
  footer { margin-top: 28px; border-top: 1px solid #e3e9e3; padding-top: 14px; font-size: 10px; color: #7a877f; line-height: 1.6; }
  .actions { max-width: 720px; margin: 16px auto 0; display: flex; justify-content: flex-end; }
  button { font: inherit; font-size: 13px; font-weight: 600; padding: 10px 18px; border-radius: 10px; border: 0; background: #14231f; color: #fff; cursor: pointer; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: 0; border-radius: 0; padding: 0; } .actions { display: none; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="brand">
      <div>
        <h1>Ledgerly</h1>
        <p>Repayment receipt</p>
      </div>
      <div class="meta">
        <strong>${escapeHtml(receipt.receiptNumber)}</strong>
        ${escapeHtml(formatDate(receipt.paidAt))}
      </div>
    </div>

    <h2>Borrower</h2>
    <dl>
      <div><dt>Name</dt><dd>${escapeHtml(receipt.borrowerName)}</dd></div>
      <div><dt>Email</dt><dd>${escapeHtml(receipt.borrowerEmail)}</dd></div>
      <div><dt>Phone</dt><dd>${escapeHtml(receipt.borrowerPhone ?? '—')}</dd></div>
      <div><dt>Borrower ID</dt><dd>#${receipt.borrowerId}</dd></div>
    </dl>

    <h2>Loan</h2>
    <dl>
      <div><dt>Loan</dt><dd>#${receipt.loanId}</dd></div>
      <div><dt>Purpose</dt><dd>${escapeHtml(receipt.loanPurpose ?? '—')}</dd></div>
      <div><dt>Principal</dt><dd>${escapeHtml(formatCurrency(receipt.loanPrincipal, 'precise'))}</dd></div>
      <div><dt>Interest rate</dt><dd>${escapeHtml(receipt.interestRate.toFixed(2))}% p.a.</dd></div>
      <div><dt>Term</dt><dd>${receipt.termMonths} months</dd></div>
      <div><dt>Monthly EMI</dt><dd>${escapeHtml(formatCurrency(receipt.monthlyPayment, 'precise'))}</dd></div>
      <div><dt>Loan status</dt><dd>${escapeHtml(receipt.loanStatus)}</dd></div>
      <div><dt>Total due</dt><dd>${escapeHtml(formatCurrency(receipt.totalDue, 'precise'))}</dd></div>
    </dl>

    <h2>Payment</h2>
    <dl>
      <div class="amount"><dt>Amount received</dt><dd>${escapeHtml(formatCurrency(receipt.amount, 'precise'))}</dd></div>
      <div><dt>Method</dt><dd>${escapeHtml(method)}</dd></div>
      <div><dt>Paid on</dt><dd>${escapeHtml(formatDate(receipt.paidAt))}</dd></div>
      <div><dt>Total repaid</dt><dd>${escapeHtml(formatCurrency(receipt.totalPaid, 'precise'))}</dd></div>
      <div><dt>Remaining balance</dt><dd>${escapeHtml(formatCurrency(receipt.remainingBalance, 'precise'))}</dd></div>
      <div><dt>Gateway reference</dt><dd>${escapeHtml(receipt.gatewayReference ?? '—')}</dd></div>
    </dl>

    ${receipt.note ? `<div class="note">Note: ${escapeHtml(receipt.note)}</div>` : ''}

    <footer>
      System-generated receipt from the audited Ledgerly repayment ledger. Retain this document for your records.
      Amounts are in Indian Rupees (INR). For queries contact your branch with receipt number ${escapeHtml(receipt.receiptNumber)}.
    </footer>
  </div>
  <div class="actions"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
</body>
</html>`

    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    if (err instanceof StoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Receipt not found' }, { status: 500 })
  }
}
