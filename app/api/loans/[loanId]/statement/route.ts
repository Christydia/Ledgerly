import { NextResponse } from 'next/server'
import { buildAmortizationSchedule, summarizeSchedule } from '@/lib/amortization'
import { canAccessLoan } from '@/lib/auth'
import { formatCurrency, formatDate, PAYMENT_METHOD_LABELS } from '@/lib/finance'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const STATUS_LABEL: Record<string, string> = {
  paid: 'Paid',
  partially_paid: 'Partial',
  due: 'Due',
  upcoming: 'Upcoming',
}

export async function GET(request: Request, { params }: { params: Promise<{ loanId: string }> }) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const { loanId: rawLoanId } = await params
  const loanId = Number(rawLoanId)
  if (!Number.isInteger(loanId) || loanId <= 0) {
    return NextResponse.json({ error: 'Invalid loan ID.' }, { status: 400 })
  }

  try {
    const store = getStore()
    const loan = store.getLoanById(loanId)
    if (!loan) return NextResponse.json({ error: 'Loan not found.' }, { status: 404 })
    if (!canAccessLoan(auth.session, loan)) {
      return NextResponse.json({ error: 'You cannot access this loan statement.' }, { status: 403 })
    }

    const payments = store.listLoanPayments(loanId)
    const schedule = buildAmortizationSchedule(loan, payments)
    const summary = summarizeSchedule(schedule)

    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'loan.statement.view',
      target: `loan:${loanId}`,
      detail: `Viewed the amortization statement for loan #${loanId}.`,
      ipHash: requestFingerprint(request),
    })

    const url = new URL(request.url)
    if (url.searchParams.get('format') !== 'html') {
      return NextResponse.json({ loan, payments, schedule, summary })
    }

    const rows = schedule
      .map(
        (row) => `<tr>
          <td>${row.period}</td>
          <td>${escapeHtml(row.dueDate ? formatDate(row.dueDate) : '—')}</td>
          <td class="num">${escapeHtml(formatCurrency(row.openingBalance, 'precise'))}</td>
          <td class="num">${escapeHtml(formatCurrency(row.emi, 'precise'))}</td>
          <td class="num">${escapeHtml(formatCurrency(row.interest, 'precise'))}</td>
          <td class="num">${escapeHtml(formatCurrency(row.principal, 'precise'))}</td>
          <td class="num">${escapeHtml(formatCurrency(row.closingBalance, 'precise'))}</td>
          <td class="status ${row.status}">${STATUS_LABEL[row.status] ?? row.status}</td>
        </tr>`,
      )
      .join('')

    const paymentRows =
      payments.length > 0
        ? payments
            .map(
              (payment) => `<tr>
                <td>${escapeHtml(formatDate(payment.paidAt))}</td>
                <td>${escapeHtml(PAYMENT_METHOD_LABELS[payment.method] ?? payment.method)}</td>
                <td class="num">${escapeHtml(formatCurrency(payment.amount, 'precise'))}</td>
                <td>${escapeHtml(payment.note ?? '—')}</td>
              </tr>`,
            )
            .join('')
        : `<tr><td colspan="4" class="empty">No repayments recorded yet.</td></tr>`

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Loan #${loanId} statement · Ledgerly</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 16px; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background: #f4f6f4; color: #14231f; }
  .sheet { max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #dbe3dc; border-radius: 16px; padding: 32px; }
  .brand { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #e3e9e3; padding-bottom: 16px; }
  .brand h1 { margin: 0; font-size: 20px; letter-spacing: -0.02em; }
  .brand p { margin: 2px 0 0; font-size: 11px; text-transform: uppercase; letter-spacing: 0.18em; color: #6b7a70; }
  .meta { text-align: right; font-size: 12px; color: #6b7a70; }
  .meta strong { display: block; color: #14231f; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  h2 { font-size: 14px; margin: 28px 0 12px; }
  .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .card { border: 1px solid #e3e9e3; border-radius: 12px; padding: 12px; }
  .card dt { font-size: 10px; text-transform: uppercase; letter-spacing: 0.12em; color: #6b7a70; }
  .card dd { margin: 4px 0 0; font-size: 16px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.1em; color: #6b7a70; padding: 8px 6px; border-bottom: 1px solid #e3e9e3; }
  td { padding: 7px 6px; border-bottom: 1px solid #f0f3f0; }
  .num { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
  .status { text-transform: capitalize; font-weight: 600; }
  .status.paid { color: #166534; }
  .status.due { color: #b91c1c; }
  .status.partially_paid { color: #b45309; }
  .status.upcoming { color: #6b7a70; font-weight: 400; }
  .empty { text-align: center; color: #6b7a70; padding: 16px; }
  footer { margin-top: 28px; border-top: 1px solid #e3e9e3; padding-top: 14px; font-size: 10px; color: #7a877f; line-height: 1.6; }
  .actions { max-width: 900px; margin: 16px auto 0; display: flex; justify-content: flex-end; }
  button { font: inherit; font-size: 13px; font-weight: 600; padding: 10px 18px; border-radius: 10px; border: 0; background: #14231f; color: #fff; cursor: pointer; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: 0; border-radius: 0; padding: 0; } .actions { display: none; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="brand">
      <div>
        <h1>Ledgerly</h1>
        <p>Loan statement</p>
      </div>
      <div class="meta">
        <strong>Loan #${loanId}</strong>
        ${escapeHtml(formatDate(new Date().toISOString()))}
      </div>
    </div>

    <h2>Account</h2>
    <div class="cards">
      <dl class="card"><dt>Borrower</dt><dd>${escapeHtml(loan.borrowerName)}</dd></dl>
      <dl class="card"><dt>Status</dt><dd style="text-transform:capitalize">${escapeHtml(loan.status)}</dd></dl>
      <dl class="card"><dt>Principal</dt><dd>${escapeHtml(formatCurrency(loan.principal, 'precise'))}</dd></dl>
      <dl class="card"><dt>Rate / term</dt><dd>${loan.interestRate.toFixed(2)}% · ${loan.termMonths}mo</dd></dl>
      <dl class="card"><dt>EMI</dt><dd>${escapeHtml(formatCurrency(loan.monthlyPayment, 'precise'))}</dd></dl>
      <dl class="card"><dt>Total due</dt><dd>${escapeHtml(formatCurrency(loan.totalDue, 'precise'))}</dd></dl>
      <dl class="card"><dt>Total paid</dt><dd>${escapeHtml(formatCurrency(loan.totalPaid, 'precise'))}</dd></dl>
      <dl class="card"><dt>Outstanding</dt><dd>${escapeHtml(formatCurrency(loan.outstanding, 'precise'))}</dd></dl>
    </div>

    <h2>Amortization schedule</h2>
    <table>
      <thead>
        <tr><th>#</th><th>Due date</th><th class="num">Opening</th><th class="num">EMI</th><th class="num">Interest</th><th class="num">Principal</th><th class="num">Closing</th><th>Status</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <h2>Repayment history</h2>
    <table>
      <thead>
        <tr><th>Date</th><th>Method</th><th class="num">Amount</th><th>Reference</th></tr>
      </thead>
      <tbody>${paymentRows}</tbody>
    </table>

    <footer>
      Interest accrued: ${escapeHtml(formatCurrency(summary.totalInterest, 'precise'))} ·
      Paid installments: ${summary.paidInstallments} of ${schedule.length} ·
      Overdue installments: ${summary.overdueInstallments}
      (${escapeHtml(formatCurrency(summary.overdueAmount, 'precise'))}).
      System-generated from the audited Ledgerly ledger. Amounts are in Indian Rupees (INR).
    </footer>
  </div>
  <div class="actions"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
</body>
</html>`

    return new Response(html, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    if (error instanceof StoreError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    console.error('[ledgerly] Statement failed:', error)
    return NextResponse.json({ error: 'Could not build the loan statement.' }, { status: 500 })
  }
}
