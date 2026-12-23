/** Area navigation reuses tiles. A global pixel revision still invalidates
 * every cached area; retain the current area's display during replacement. */
export function pixelRevision() {
  let version: number | undefined, area = '';
  return (nextArea: string, nextVersion: number) => {
    const action = version !== undefined && version !== nextVersion
      ? area === nextArea ? 'invalidate' : 'clear' : null;
    version = nextVersion; area = nextArea;
    return action;
  };
}
