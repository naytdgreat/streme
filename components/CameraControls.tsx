import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

interface CameraControlsProps {
    onZoomChange: (zoom: number) => void;
    onFocusTap?: () => void;
    visible: boolean;
}

export default function CameraControls({ onZoomChange, onFocusTap, visible }: CameraControlsProps) {
    const [zoom, setZoom] = useState(1.0);
    const [showSlider, setShowSlider] = useState(false);

    if (!visible) return null;

    const handleZoomChange = (val: number) => {
        setZoom(val);
        onZoomChange(val);
    };

    return (
        <View style={styles.container}>
            {/* Toggle Slider Button */}
            <TouchableOpacity
                style={styles.controlBtn}
                onPress={(e) => {
                    e.stopPropagation();
                    setShowSlider(!showSlider);
                }}
            >
                <Ionicons name="search" size={24} color="#fff" />
                <Text style={styles.btnText}>{zoom.toFixed(1)}x</Text>
            </TouchableOpacity>

            {/* Zoom Slider Popup */}
            {showSlider && (
                <View style={styles.sliderContainer}>
                    <Text style={styles.label}>Zoom</Text>
                    <Slider
                        style={{ width: 150, height: 40 }}
                        minimumValue={1.0}
                        maximumValue={10.0}
                        step={0.1}
                        value={zoom}
                        onValueChange={handleZoomChange}
                        minimumTrackTintColor="#f44"
                        maximumTrackTintColor="#ccc"
                        thumbTintColor="#fff"
                    />
                </View>
            )}

            {/* Focus Button (Simulation) */}
            {onFocusTap && (
                <TouchableOpacity
                    style={[styles.controlBtn, { marginTop: 10 }]}
                    onPress={(e) => {
                        e.stopPropagation();
                        onFocusTap();
                    }}
                >
                    <Ionicons name="scan-outline" size={24} color="#fff" />
                    <Text style={styles.btnText}>Focus</Text>
                </TouchableOpacity>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        position: 'absolute',
        left: 20,
        top: '30%',
        alignItems: 'center',
        zIndex: 100,
    },
    controlBtn: {
        width: 50,
        height: 50,
        borderRadius: 25,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#555',
    },
    btnText: {
        color: '#fff',
        fontSize: 10,
        marginTop: 2,
    },
    sliderContainer: {
        position: 'absolute',
        left: 60,
        top: 0,
        backgroundColor: 'rgba(0,0,0,0.8)',
        borderRadius: 10,
        padding: 10,
        alignItems: 'center',
        flexDirection: 'row',
    },
    label: {
        color: '#fff',
        fontSize: 12,
        marginRight: 10,
    }
});
