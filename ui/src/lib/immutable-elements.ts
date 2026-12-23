import { freezeRow } from './freeze-rows.ts';
import { identifiedGrains, storedElement, type Element, type Elements, type Kind, type ReadElements } from './sync.ts';
/** Session-owned projection of immutable UI/server rows. Generic sync helpers
 * still accept mutable callers; only the interactive store opts into caching. */
export function immutableElements(review = false) {
  const cache = { grains: new WeakMap<object, Elements['grains'][number]>(), spots: new WeakMap<object, Elements['spots'][number]>(), labels: new WeakMap<object, Elements['labels'][number]>() };
  return <K extends Kind>(kind: K, input: ReadElements[K]): Elements[K] => input.flatMap(value => {
    if (value.id == null || ('retired' in value && value.retired)) return [];
    let row = cache[kind].get(value) as Element | undefined;
    if (!row) {
      freezeRow(value);
      row = kind === 'grains' ? storedElement('grains', identifiedGrains([value as ReadElements['grains'][number]])[0])
        : storedElement(kind, value as Elements[K][number]);
      // Keep local review evidence in the outbox, exactly as pendingElements.
      if (review && kind === 'spots' && 'grain_link_review' in value && value.grain_link_review) row = { ...row, grain_link_review: value.grain_link_review } as Element;
      (cache[kind] as WeakMap<object, Element>).set(value, freezeRow(row as Element));
    }
    return [row];
  }) as Elements[K];
}
