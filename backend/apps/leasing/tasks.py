from celery import shared_task

from . import tenancy


@shared_task(soft_time_limit=600)
def renewal_heads_up() -> int:
    """Monday morning: managers see leases ending in 30 days that have had no renewal notice."""
    return tenancy.weekly_renewal_heads_up()
