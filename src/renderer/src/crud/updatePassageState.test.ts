import MemorySource from '@orbit/memory';
import {
  AddRecordOperation,
  RecordSchema,
  RecordOperation,
  RecordTransformBuilder,
  ReplaceAttributeOperation,
} from '@orbit/records';
import { UpdateMediaStateOps } from './updatePassageState';
import { ActivityStates } from '../model';

const schema = new RecordSchema({
  models: {
    user: { attributes: { name: { type: 'string' } } },
    passage: {
      attributes: { state: { type: 'string' } },
      relationships: {},
    },
    artifacttype: { attributes: { typename: { type: 'string' } } },
    mediafile: {
      attributes: {
        originalFile: { type: 'string' },
        transcriptionstate: { type: 'string' },
        dateUpdated: { type: 'string' },
      },
      relationships: {
        artifactType: { kind: 'hasOne', type: 'artifacttype' },
        passage: { kind: 'hasOne', type: 'passage' },
        lastModifiedByUser: { kind: 'hasOne', type: 'user' },
      },
    },
    passagestatechange: {
      attributes: {
        state: { type: 'string' },
        comments: { type: 'string' },
        dateCreated: { type: 'string' },
      },
      relationships: {
        passage: { kind: 'hasOne', type: 'passage' },
        lastModifiedByUser: { kind: 'hasOne', type: 'user' },
      },
    },
  },
});

const setup = async (artifactTypeId: string | null) => {
  const memory = new MemorySource({ schema });
  await memory.update((t) => [
    t.addRecord({
      type: 'mediafile',
      id: 'm1',
      attributes: { originalFile: 'take.mp3' },
      relationships: {
        passage: { data: { type: 'passage', id: 'p1' } },
        artifactType: {
          data: artifactTypeId
            ? { type: 'artifacttype', id: artifactTypeId }
            : null,
        },
      },
    }),
  ]);
  const ops: RecordOperation[] = [];
  UpdateMediaStateOps(
    'm1',
    'p1',
    ActivityStates.Transcribed,
    'u1',
    new RecordTransformBuilder(),
    ops,
    memory,
    ''
  );
  return ops;
};

const stateChange = (ops: RecordOperation[]) =>
  ops.find(
    (op) =>
      op.op === 'addRecord' &&
      (op as AddRecordOperation).record.type === 'passagestatechange'
  ) as AddRecordOperation | undefined;

const transcriptionState = (ops: RecordOperation[]) =>
  ops.find(
    (op) =>
      op.op === 'replaceAttribute' &&
      (op as ReplaceAttributeOperation).attribute === 'transcriptionstate'
  ) as ReplaceAttributeOperation | undefined;

describe('UpdateMediaStateOps', () => {
  it('records the passage state for vernacular media', async () => {
    const ops = await setup(null);

    expect(stateChange(ops)?.record.attributes?.state).toBe(
      ActivityStates.Transcribed
    );
    expect(stateChange(ops)?.record.attributes?.comments).toBe('take.mp3');
  });

  it('leaves the passage state alone for typed artifact media', async () => {
    // A back translation is not the vernacular transcription, so completing or
    // rejecting one must not advance the passage's own workflow state. The
    // history entry still carries the file name, as it does for a note.
    const ops = await setup('at-bt');

    expect(stateChange(ops)?.record.attributes?.state).toBe('');
    expect(stateChange(ops)?.record.attributes?.comments).toBe('take.mp3');
  });

  it('still stamps the media record with the new state either way', async () => {
    for (const artifactType of [null, 'at-bt']) {
      const ops = await setup(artifactType);
      expect(transcriptionState(ops)?.value).toBe(ActivityStates.Transcribed);
    }
  });
});
