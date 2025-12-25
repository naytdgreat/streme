import TcpSocket from 'react-native-tcp-socket';

interface SignalingMessage {
    type: 'offer' | 'answer' | 'ice-candidate' | 'join' | 'leave';
    from: string;
    to?: string;
    data?: any;
}

export class SignalingService {
    private socket: any = null;
    private host: string;
    private port: number;
    private messageHandlers: Map<string, (data: any) => void> = new Map();
    private buffer: string = '';

    constructor(host: string, port: number) {
        this.host = host;
        this.port = port;
    }

    /**
     * Connect to the signaling server
     */
    connect(): Promise<void> {
        return new Promise((resolve, reject) => {
            try {
                console.log(`[Client] Connecting to ${this.host}:${this.port}`);

                this.socket = TcpSocket.createConnection(
                    {
                        host: this.host,
                        port: this.port,
                    },
                    () => {
                        console.log('[Client] Connected to signaling server');
                        resolve();
                    }
                );

                // Handle incoming data
                this.socket.on('data', (data: Buffer) => {
                    this.buffer += data.toString();

                    // Process complete messages (separated by newlines)
                    const messages = this.buffer.split('\n');
                    this.buffer = messages.pop() || ''; // Keep incomplete message in buffer

                    messages.forEach((msgStr) => {
                        if (msgStr.trim()) {
                            try {
                                const message: SignalingMessage = JSON.parse(msgStr);
                                console.log('[Client] Received message:', message.type);
                                this.handleMessage(message);
                            } catch (error) {
                                console.error('[Client] Error parsing message:', error);
                            }
                        }
                    });
                });

                this.socket.on('close', () => {
                    console.log('[Client] Connection closed');
                    this.triggerHandler('disconnect', null);
                });

                this.socket.on('error', (error: Error) => {
                    console.error('[Client] Connection error:', error);
                    reject(error);
                });

            } catch (error) {
                console.error('[Client] Failed to connect:', error);
                reject(error);
            }
        });
    }

    /**
     * Send a message to the server
     */
    send(message: SignalingMessage) {
        if (this.socket) {
            try {
                this.socket.write(JSON.stringify(message) + '\n');
                console.log('[Client] Sent message:', message.type);
            } catch (error) {
                console.error('[Client] Error sending message:', error);
            }
        } else {
            console.warn('[Client] Cannot send message: not connected');
        }
    }

    /**
     * Register a message handler
     */
    on(event: string, callback: (data: any) => void) {
        this.messageHandlers.set(event, callback);
    }

    /**
     * Disconnect from the server
     */
    disconnect() {
        if (this.socket) {
            console.log('[Client] Disconnecting');
            this.socket.destroy();
            this.socket = null;
        }
    }

    /**
     * Handle incoming messages
     */
    private handleMessage(message: SignalingMessage) {
        this.triggerHandler(message.type, message.data);
    }

    /**
     * Trigger registered handlers
     */
    private triggerHandler(event: string, data: any) {
        const handler = this.messageHandlers.get(event);
        if (handler) {
            handler(data);
        }
    }
}
