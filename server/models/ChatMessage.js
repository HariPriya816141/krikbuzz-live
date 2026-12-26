import mongoose from 'mongoose';

const chatMessageSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  matchId: { type: String, required: true },
  text: { type: String, required: true, trim: true, minlength: 1, maxlength: 500 },
  moderationStatus: { type: String, enum: ['approved'], default: 'approved', required: true },
  timestamp: { type: Date, default: Date.now }
}, { versionKey: false });

chatMessageSchema.index({ matchId: 1, timestamp: -1 });
chatMessageSchema.index({ userId: 1, matchId: 1, timestamp: -1 });

export default mongoose.model('ChatMessage', chatMessageSchema);
