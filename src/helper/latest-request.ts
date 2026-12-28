// A stale async result must not overwrite a newer request or a different
// controller's data, even after switching A → B → A.
export const createLatestRequestGuard = <T>(currentContext: () => T) => {
  let generation = 0
  return {
    begin() {
      const id = ++generation
      const context = currentContext()
      return () => generation === id && Object.is(currentContext(), context)
    },
    invalidate() {
      generation++
    },
  }
}
