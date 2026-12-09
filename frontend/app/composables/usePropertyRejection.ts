export function usePropertyRejection() {
  const projectId = useState('property-rejection-id', () => '')

  function openRejection(id: string) {
    projectId.value = id
  }

  function closeRejection() {
    projectId.value = ''
  }

  return { projectId: readonly(projectId), openRejection, closeRejection }
}
