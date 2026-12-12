from django.urls import path
from rest_framework.routers import SimpleRouter

from . import views

router = SimpleRouter()
router.register("expenses", views.ExpenseViewSet, basename="expense")

org_urls = [
    path("statements/", views.StatementView.as_view(), name="statement"),
    path("analytics/", views.AnalyticsView.as_view(), name="analytics"),
    path("income-expenditure/", views.IncomeExpenditureView.as_view(), name="income-expenditure"),
    *router.urls,
]
platform_urls = [path("metrics/", views.PlatformMetricsView.as_view(), name="platform-metrics")]
