import mongoose from 'mongoose';

const ballSchema = new mongoose.Schema({
  matchId: { type: String, required: true },
  seq: { type: Number, required: true, min: 1 },
  innings: { type: Number, required: true, min: 1 },
  over: { type: Number, required: true, min: 1 },
  ball: { type: Number, required: true, min: 1, max: 6 },
  runs: { type: Number, required: true, min: 0, max: 6 },
  extraRuns: { type: Number, required: true, min: 0, default: 0 },
  wicket: { type: Boolean, default: false },
  deliveryType: { type: String, enum: ['legal', 'wide', 'no-ball'], default: 'legal', required: true },
  commentary: { type: String, default: '', maxlength: 500 },
  timestamp: { type: Date, default: Date.now }
}, { versionKey: false });

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, innings: 1, over: 1, seq: 1 });
ballSchema.index({ matchId: 1, commentary: 1, seq: 1 });

export default mongoose.model('Ball', ballSchema);
