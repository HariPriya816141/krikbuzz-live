import mongoose from 'mongoose';

const matchSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  homeTeam: { type: String, required: true },
  awayTeam: { type: String, required: true },
  innings: { type: Number, min: 1, default: 1 },
  runs: { type: Number, min: 0, default: 0 },
  wickets: { type: Number, min: 0, max: 10, default: 0 },
  legalBalls: { type: Number, min: 0, default: 0 },
  lastSeq: { type: Number, min: 0, default: 0 },
  simulatorLockOwner: { type: String, default: null },
  simulatorLockExpiresAt: { type: Date, default: null }
}, { timestamps: true, versionKey: false });

export default mongoose.model('Match', matchSchema);
