from celery import shared_task

from . import services


@shared_task(acks_late=True, soft_time_limit=60)
def fan_out(alert_id: str) -> dict:
    """Push + SMS to everyone who must hear about a new alert ("alerts" queue, high priority)."""
    return services.fan_out(alert_id)


@shared_task(soft_time_limit=50)
def housekeeping() -> dict:
    """Every minute: push receipts, SMS fallback for unconfirmed pushes, SMS delivery status."""
    return services.check_deliveries()


# The AI tasks below are sent to the default queue (queue="default" at the call site and in the beat
# entry), never the "alerts" queue: nothing slow may sit in front of a panic alert.


@shared_task(soft_time_limit=90)
def triage_report(report_id: str) -> str:
    """AI reads a security report after the rules have sorted it; may raise its urgency and alert staff."""
    from . import monitoring

    return monitoring.triage(report_id).urgency


@shared_task(soft_time_limit=600)
def weekly_digest() -> int:
    """Monday morning: each estate's office gets last week's security summary."""
    from . import monitoring

    return monitoring.send_weekly_digests()
