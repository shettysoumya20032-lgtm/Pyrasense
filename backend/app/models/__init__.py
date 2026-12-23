"""Import every model so Base.metadata knows all tables (Alembic relies on this)."""
from .landscape import Asset, Dataset, FireObservation, Scenario, ServiceStatus, TerrainCell, Unit, WeatherHour, Zone
from .simulation import (SimComparison, SimComparisonRun, SimConfig, SimEvent, SimFrame, SimMetric,
                         SimOperatorAction, SimRun, SimSatelliteDetection)
from .cameras import Camera, CameraCapture, CameraHeartbeat, CaptureDetection, MonitoringRequest
from .wildlife import (AnomalyCamera, EvidenceItem, FireAlert, Incident, InvestigationStep, SpeciesBaseline,
                       WildlifeAnomaly, WildlifeHerd, WildlifeObservation)
from .prediction import (AllocationPlan, AuditLog, CellRisk, PlanAssignment, PlanUncoveredZone, RiskRun,
                         SpreadResult, SpreadRun)

__all__ = [n for n in dir() if n[0].isupper()]
