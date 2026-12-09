export function useProjects() {
  const { ready, api } = useSlogiRuntime()
  const projects = useState<any[]>('slogi-projects', () => [])

  function refresh() {
    const runtime = api()
    projects.value = runtime?.phase0?.projectRepository?.listAll?.() || []
  }

  function isArchived(project: any) {
    return Boolean(api()?.phase0?.spaceLifecycle?.isArchivedProject?.(project))
  }

  const activeProjects = computed(() => projects.value.filter(project => !isArchived(project)))
  const archivedProjects = computed(() => projects.value.filter(isArchived))
  const searchProjects = computed(() => activeProjects.value.filter((project) => {
    const lifecycle = api()?.phase0?.spaceLifecycle
    return lifecycle?.isSearchCandidateProject ? lifecycle.isSearchCandidateProject(project) : false
  }))
  const inWorkProjects = computed(() => activeProjects.value.filter((project) => {
    const lifecycle = api()?.phase0?.spaceLifecycle
    return lifecycle?.isActiveWorkProject ? lifecycle.isActiveWorkProject(project) : false
  }))
  const proposalProjects = computed(() => activeProjects.value.filter(project => api()?.proposal?.isProposalProject?.(project)))
  const approvalProjects = computed(() => activeProjects.value.filter(project => api()?.approval?.isApprovalProject?.(project)))
  const repairProjects = computed(() => activeProjects.value.filter(project => api()?.repair?.isRepairProject?.(project)))

  if (import.meta.client) {
    const events = ['slogi:runtime-ready', 'slogi:locations-updated', 'slogi:workspace-updated', 'slogi:shared-workspace-ready']
    watch(ready, value => { if (value) refresh() }, { immediate: true })
    onMounted(() => {
      events.forEach(name => window.addEventListener(name, refresh))
      refresh()
    })
    onBeforeUnmount(() => events.forEach(name => window.removeEventListener(name, refresh)))
  }

  return { projects: readonly(projects), activeProjects, archivedProjects, isArchived, searchProjects, inWorkProjects, proposalProjects, approvalProjects, repairProjects, refresh }
}
