import TcpSocket from 'react-native-tcp-socket';

interface SignalingMessage {
    type: 'offer' | 'answer' | 'ice-candidate' | 'join' | 'leave';
    from: string;
    to?: string;
    data?: any;
}

interface Client {
    socket: any;
    id: string;
}

export class LocalSignalingServer {
    private static activeServers: Map<number, LocalSignalingServer> = new Map();
    private server: any = null;
    private clients: Map<string, Client> = new Map();
    private port: number;
    private onClientConnected?: (clientId: string) => void;
    private onClientDisconnected?: (clientId: string) => void;
    private onMessage?: (message: SignalingMessage) => void;

    constructor(port: number = 8080) {
        this.port = port;
    }

    private sleep(ms: number) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Start the signaling server with retry logic
     */
    async start(ipAddress: string, retryCount: number = 0): Promise<void> {
        return new Promise(async (resolve, reject) => {
            try {
                // Completely stop existing server if any
                const existing = LocalSignalingServer.activeServers.get(this.port);
                if (existing && existing !== this) {
                    console.log(`[SignalingServer] Another instance discovered on port ${this.port}, stopping it first...`);
                    existing.stop();
                    await this.sleep(300);
                }

                if (this.server || retryCount > 0) {
                    this.stop();
                    await this.sleep(300); // Short delay for OS release
                }

                this.server = TcpSocket.createServer((socket: any) => {
                    const clientId = `client-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

                    this.clients.set(clientId, { socket, id: clientId });
                    this.onClientConnected?.(clientId);

                    socket.on('data', (data: Buffer) => {
                        try {
                            const message: SignalingMessage = JSON.parse(data.toString());
                            message.from = clientId;
                            this.handleMessage(message);
                        } catch (error) {
                            // Suppress parse errors from keep-alives or junk
                        }
                    });

                    socket.on('close', () => {
                        this.clients.delete(clientId);
                        this.onClientDisconnected?.(clientId);
                        this.broadcast({ type: 'leave', from: clientId });
                    });

                    socket.on('error', () => {
                        // Suppress socket errors to avoid log spam
                    });
                });

                this.server.on('error', async (error: any) => {
                    const errorMsg = error?.message || error?.code || String(error);

                    if (error?.code === 'EADDRINUSE' && retryCount < 5) {
                        // Silent retry for common port conflict
                        this.stop();
                        await this.sleep(1000);
                        try {
                            await this.start(ipAddress, retryCount + 1);
                            resolve();
                        } catch (e) {
                            reject(e);
                        }
                    } else {
                        console.error('[SignalingServer] Critical Error:', errorMsg);
                        reject(error);
                    }
                });

                this.server.listen({ port: this.port, host: '0.0.0.0' }, () => {
                    console.log(`[SignalingServer] Online at ${ipAddress}:${this.port} (Attempt ${retryCount + 1})`);
                    LocalSignalingServer.activeServers.set(this.port, this);
                    resolve();
                });

            } catch (error) {
                reject(error);
            }
        });
    }

    /**
     * Stop the signaling server and all clients
     */
    stop() {
        if (!this.server && this.clients.size === 0) return;

        this.clients.forEach((client) => {
            try {
                client.socket.destroy();
            } catch (e) { }
        });
        this.clients.clear();

        if (this.server) {
            try {
                this.server.close();
            } catch (e) { }
            this.server = null;
        }

        if (LocalSignalingServer.activeServers.get(this.port) === this) {
            LocalSignalingServer.activeServers.delete(this.port);
        }
    }

    private handleMessage(message: SignalingMessage) {
        this.onMessage?.(message);
        if (message.to) {
            this.sendToClient(message.to, message);
        } else {
            this.broadcast(message, message.from);
        }
    }

    sendToClient(clientId: string, message: SignalingMessage) {
        const client = this.clients.get(clientId);
        if (client) {
            try {
                client.socket.write(JSON.stringify(message) + '\n');
            } catch (e) { }
        }
    }

    broadcast(message: SignalingMessage, excludeId?: string) {
        const payload = JSON.stringify(message) + '\n';
        this.clients.forEach((client) => {
            if (client.id !== excludeId) {
                try {
                    client.socket.write(payload);
                } catch (e) { }
            }
        });
    }

    setOnClientConnected(callback: (clientId: string) => void) { this.onClientConnected = callback; }
    setOnClientDisconnected(callback: (clientId: string) => void) { this.onClientDisconnected = callback; }
    setOnMessage(callback: (message: SignalingMessage) => void) { this.onMessage = callback; }
}
