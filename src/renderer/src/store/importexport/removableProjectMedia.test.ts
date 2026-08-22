import { InitializedRecord } from '@orbit/records';
import { MediaFile } from '../../model';
import { removableProjectMedia } from './removableProjectMedia';

const IP_TYPE = 'at-ip';

const media = (id: string, plan: string, artifactType?: string) =>
  ({
    id,
    type: 'mediafile',
    attributes: { originalFile: `${id}.mp3` },
    relationships: {
      plan: { data: { type: 'plan', id: plan } },
      artifactType: {
        data: artifactType ? { type: 'artifacttype', id: artifactType } : null,
      },
    },
  }) as unknown as MediaFile & InitializedRecord;

const ids = (
  all: (MediaFile & InitializedRecord)[],
  planIds: string[],
  ipTypeId: string | null
) => removableProjectMedia(all, planIds, ipTypeId).map((m) => m.id);

describe('removableProjectMedia', () => {
  const all = [
    media('vern', 'plan1'),
    media('bt', 'plan1', 'at-bt'),
    media('ip', 'plan1', IP_TYPE),
    media('other-project', 'plan2'),
  ];

  it('takes the project media, whatever their artifact type', () => {
    expect(ids(all, ['plan1'], IP_TYPE)).toContain('vern');
    expect(ids(all, ['plan1'], IP_TYPE)).toContain('bt');
  });

  it('leaves media on another project alone', () => {
    expect(ids(all, ['plan1'], IP_TYPE)).not.toContain('other-project');
  });

  it('spares Intellectual Property release recordings', () => {
    // They belong to the organization, not the project: the
    // intellectualproperty record that points at one is scoped by
    // organization and survives the project, so deleting the mediafile
    // leaves that record pointing at nothing.
    expect(ids(all, ['plan1'], IP_TYPE)).not.toContain('ip');
  });

  it('spares nothing when the artifact type is not in the cache', () => {
    // getTypeId returns '' for a slug it cannot resolve
    // (crud/useArtifactType.ts:123). The old behaviour stands in that case:
    // this fix narrows the window, it does not close it.
    expect(ids(all, ['plan1'], '')).toContain('ip');
  });

  it('spares nothing, rather than the vernacular, without an id', () => {
    // getTypeId answers null for the Vernacular slug, and vernacular is the
    // absence of the relationship, so a null id compared directly would spare
    // every vernacular recording and take the IP ones.
    expect(ids(all, ['plan1'], null)).toEqual(['vern', 'bt', 'ip']);
  });

  it('spares only the artifact type id it was given', () => {
    // getTypeId picks one artifacttype record per slug, by whether it has a
    // remoteId, so IP media pointing at the other record for the same slug
    // are still taken.
    expect(
      ids([media('ip-offline', 'plan1', 'at-ip-offline')], ['plan1'], IP_TYPE)
    ).toContain('ip-offline');
  });
});
