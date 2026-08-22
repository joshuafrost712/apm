import { InitializedRecord } from '@orbit/records';
import { MediaFile } from '../../model';
import { related } from '../../crud/related';

// The media a project's local records are replaced from: everything on the
// project's plans except its Intellectual Property release recordings, which
// are owned by the organization rather than the project and outlive it.
//
// ipTypeId is the local id getTypeId() resolves for the IntellectualProperty
// slug. It is '' when no such artifacttype record is in the cache, and
// getTypeId picks one record per slug, so IP media pointing at a different
// artifacttype record for the same slug are still selected. An empty id spares
// nothing rather than sparing the vernacular, which is what comparing against
// it directly would do, since vernacular is the absence of the relationship.
export const removableProjectMedia = (
  media: (MediaFile & InitializedRecord)[],
  planIds: string[],
  ipTypeId: string | null
) =>
  media.filter(
    (m) =>
      planIds.includes(related(m, 'plan')) &&
      (!ipTypeId || related(m, 'artifactType') !== ipTypeId)
  );
