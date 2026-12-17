from __future__ import annotations

import math
from typing import Any

LOAN_STATUSES = ('pending', 'active', 'paid', 'defaulted', 'rejected')
PAYMENT_METHODS = ('upi', 'bank_transfer', 'card', 'cash', 'check', 'razorpay')
DOCUMENT_CATEGORIES = ('id_proof', 'income_proof', 'bank_statement', 'contract', 'other')

ALLOWED_EXTENSIONS = {'.pdf', '.png', '.jpg', '.jpeg', '.webp', '.docx'}
ALLOWED_MIME_TYPES = {
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream',
}


def monthly_payment(principal: float, annual_rate_pct: float, months: int) -> float:
    """Compute the fixed monthly installment for an amortized loan."""
    if principal <= 0 or months <= 0:
        return 0.0

    monthly_rate = annual_rate_pct / 1200.0
    if monthly_rate == 0:
        return principal / months

    return (principal * monthly_rate) / (1.0 - math.pow(1.0 + monthly_rate, -months))


def assess_loan_risk(
    *,
    principal: float,
    interest_rate: float,
    term_months: int,
    credit_score: int | None,
    monthly_income: float | None,
    payments_count: int,
    total_paid: float,
    total_due: float,
    status: str,
    documents_count: int,
) -> dict[str, Any]:
    """Score a loan application or active facility based on credit, DTI, docs, and payment history."""
    score = 48.0
    factors: list[dict[str, str]] = []

    if credit_score is not None:
        if credit_score >= 740:
            score -= 18
            factors.append({'label': f'Strong credit ({credit_score})', 'impact': 'positive'})
        elif credit_score >= 670:
            score -= 8
            factors.append({'label': f'Prime credit ({credit_score})', 'impact': 'positive'})
        elif credit_score >= 600:
            score += 8
            factors.append({'label': f'Fair credit ({credit_score})', 'impact': 'neutral'})
        else:
            score += 22
            factors.append({'label': f'Subprime credit ({credit_score})', 'impact': 'negative'})
    else:
        score += 10
        factors.append({'label': 'No credit score on file', 'impact': 'negative'})

    installment = monthly_payment(principal, interest_rate, term_months)
    if monthly_income and monthly_income > 0:
        dti_pct = (installment / monthly_income) * 100.0
        if dti_pct <= 20:
            score -= 12
            factors.append({'label': f'Low payment-to-income ({dti_pct:.0f}%)', 'impact': 'positive'})
        elif dti_pct <= 35:
            factors.append({'label': f'Manageable DTI ({dti_pct:.0f}%)', 'impact': 'neutral'})
        else:
            score += 18
            factors.append({'label': f'High payment-to-income ({dti_pct:.0f}%)', 'impact': 'negative'})
    else:
        score += 6
        factors.append({'label': 'Unverified monthly income', 'impact': 'neutral'})

    if documents_count >= 2:
        score -= 6
        factors.append({'label': f'{documents_count} verification docs attached', 'impact': 'positive'})
    elif documents_count == 0:
        score += 6
        factors.append({'label': 'No supporting documents uploaded', 'impact': 'negative'})

    if status == 'defaulted':
        score += 28
        factors.append({'label': 'Loan currently in default', 'impact': 'negative'})
    elif payments_count > 0 and total_due > 0:
        repaid_pct = (total_paid / total_due) * 100.0
        if repaid_pct >= 50:
            score -= 10
            factors.append({'label': f'{repaid_pct:.0f}% principal+interest repaid', 'impact': 'positive'})
        else:
            score -= 4
            factors.append({'label': f'{payments_count} on-book payments', 'impact': 'positive'})

    clamped_score = max(5, min(95, round(score)))
    if clamped_score < 30:
        level, recommendation = 'low', 'approve'
    elif clamped_score < 55:
        level, recommendation = 'moderate', 'approve with standard terms'
    elif clamped_score < 75:
        level, recommendation = 'elevated', 'review documents'
    else:
        level, recommendation = 'high', 'decline or require collateral'

    suggested_rate = round(max(4.5, min(29.9, 5.5 + (clamped_score * 0.16))), 2)
    summary = (
        f'Risk score {clamped_score}/100 ({level}). '
        f'Monthly EMI is ₹{installment:,.2f} over {term_months} months; '
        f'recommended action: {recommendation}.'
    )

    return {
        'riskScore': clamped_score,
        'riskLevel': level,
        'summary': summary,
        'factors': factors[:5],
        'recommendation': recommendation,
        'suggestedRate': suggested_rate,
    }


def generate_portfolio_insights(dashboard: dict[str, Any]) -> dict[str, Any]:
    """Summarize portfolio health, exposure highlights, and operational alerts."""
    stats = dashboard['stats']
    loans = dashboard['loans']
    active_loans = [loan for loan in loans if loan['status'] == 'active']
    pending_loans = [loan for loan in loans if loan['status'] == 'pending']
    defaulted_loans = [loan for loan in loans if loan['status'] == 'defaulted']
    missing_docs = [
        loan for loan in loans
        if loan['status'] in ('pending', 'active') and loan.get('documentsCount', 0) == 0
    ]

    headline = (
        f"₹{stats['outstanding']:,.0f} outstanding across {stats['activeCount']} active loans "
        f"with a {stats['defaultRate']:.1f}% default rate."
    )

    insights = [
        f"Collected ₹{stats['collected']:,.2f} to date against ₹{stats['totalDisbursed']:,.0f} disbursed at an average {stats['avgRate']:.2f}% annual interest.",
        f"{len(pending_loans)} pending application(s) await underwriting review and {len(active_loans)} active loan(s) are generating repayments.",
    ]
    if loans:
        largest = max(loans, key=lambda loan: loan['principal'])
        insights.append(
            f"Largest exposure is Loan #{largest['id']} ({largest['borrowerName']}) at ₹{largest['principal']:,.0f}."
        )

    alerts = [
        f"Loan #{loan['id']} ({loan['borrowerName']}) is defaulted with ₹{loan['outstanding']:,.2f} remaining."
        for loan in defaulted_loans
    ]
    if missing_docs:
        alerts.append(
            f"{len(missing_docs)} active/pending loan(s) have no verification documents attached yet."
        )

    return {
        'headline': headline,
        'insights': insights,
        'alerts': alerts,
    }
