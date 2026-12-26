import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import mongoose from 'mongoose';
import { configureMongoDns, connectDatabase, safeMongoErrorDetails } from '../config/database.js';

test('MongoDB DNS uses configured resolvers and a local-development fallback', () => {
  const previousServers = dns.getServers();
  try {
    assert.deepEqual(configureMongoDns('1.1.1.1, 8.8.8.8'), ['1.1.1.1', '8.8.8.8']);
    assert.deepEqual(dns.getServers(), ['1.1.1.1', '8.8.8.8']);
    assert.deepEqual(configureMongoDns(''), ['8.8.8.8']);
    assert.deepEqual(dns.getServers(), ['8.8.8.8']);
  } finally {
    dns.setServers(previousServers);
  }
});

test('MongoDB connection diagnostics retain safe topology details and redact credentials', () => {
  const serverError = Object.assign(new Error('connect ETIMEOUT to mongodb://private-user:private-pass@node.example:27017/db'), {
    name: 'MongoNetworkTimeoutError', code: 'ETIMEDOUT'
  });
  serverError.cause = Object.assign(new Error('nested cause user=private-user password=private-pass'), {
    name: 'SocketError', code: 'ECONNREFUSED'
  });
  const topology = {
    type: 'ReplicaSetNoPrimary',
    servers: new Map([['node.example:27017', { type: 'Unknown', error: serverError }]])
  };
  const privateUri = 'mongodb+srv:' + '/' + '/private-user:private-pass@cluster.example/db';
  const error = Object.assign(new Error(`selection failed for ${privateUri}`), {
    name: 'MongooseServerSelectionError', reason: topology
  });

  const details = safeMongoErrorDetails(error);
  const serialized = JSON.stringify(details);
  assert.equal(details.errorName, 'MongooseServerSelectionError');
  assert.equal(details.topology.type, 'ReplicaSetNoPrimary');
  assert.equal(details.topology.servers[0].errorCode, 'ETIMEDOUT');
  assert.equal(details.topology.servers[0].cause.errorCode, 'ECONNREFUSED');
  assert.match(serialized, /node\.example:27017/);
  assert.doesNotMatch(serialized, /private-user|private-pass|mongodb\+srv:\/\//);
});

test('connectDatabase applies the environment resolver before Mongoose starts connecting', async () => {
  const previousServers = dns.getServers();
  const previousSetting = process.env.MONGODB_DNS_SERVERS;
  const originalConnect = mongoose.connect;
  let observedServers;
  try {
    process.env.MONGODB_DNS_SERVERS = '1.1.1.1, 8.8.8.8';
    mongoose.connect = async () => {
      observedServers = dns.getServers();
      return mongoose;
    };
    await connectDatabase('mongodb://safe-test-host.invalid/krikbuzz-test');
    assert.deepEqual(observedServers, ['1.1.1.1', '8.8.8.8']);
  } finally {
    mongoose.connect = originalConnect;
    if (previousSetting === undefined) delete process.env.MONGODB_DNS_SERVERS;
    else process.env.MONGODB_DNS_SERVERS = previousSetting;
    dns.setServers(previousServers);
  }
});
