export {}

declare global {
  interface Window {
    SLOGI_PHASE0_CONFIG: any
    SLOGI_CONFIG: any
    SlogiCloud: any
    SlogiPro: any
    SlogiWorkflow: any
    SlogiPhase0: any
    SlogiSearchSpaceCard: any
    SlogiPremisesListCard: any
    SlogiCianFeed: any
    SlogiCianMapData: any
    SlogiClusterGeometry: any
    SlogiWorkCalendar: any
    SlogiProposalStage: any
    SlogiApprovalStage: any
    SlogiRepairStage: any
    SlogiRepairEstimateCatalog?: {
      importWorkbook(file: File): Promise<{ sections: unknown[]; catalogVersion: string }>
    }
    SlogiRepairEstimate: any
    SlogiRepairDocumentsXlsx?: any
    SlogiProposalDocument: any
    SLOGI_CLUSTERS_GEOJSON: any
    OfficeZip: any
    ymaps: any
  }
}
