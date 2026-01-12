import React, { useEffect, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
// import patternData from "../csvjson.json";
import UploadOptions from './UploadOptions';
import syncOrdersToNocoDb from "../utility/SyncOrderToNocoDb"
import axios from "axios"
import { useGlobalContext } from '../context/PicklistRecordContext';
import { fetchstyleDetailsFromGoogleSheet } from '../services/googleSheet.service';
import { rawMaterialService } from '../services/rawMaterial.service';
import { updateFabricStock } from '../services/stockUpdate.service';
import { useParams } from 'react-router-dom';
import { UPDATE_ACCESSORY_STOCK, UPDATE_PICKLIST_HISTORY } from '../services/picklist_history.service';
// import { generateReport } from '../utility/GenerateReport';
const SideBar = ({ syncOrders, picklistRecords }) => {
  // const { patterns: patternData, loading, coordsData } = useGlobalContext();
  const { loading, coordsData } = useGlobalContext();
  const [picklistLoading, setPicklistLoading] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [alterSyncOrders, setAlterSyncOrder] = useState([]);
  const [patternLoading, setPatternLoading] = useState(false);
  const [serviceLoading, setServiceLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [googleSheetPatternData, setGoogleSheetPatternData] = useState([]);
  const [stock, setStock] = useState([]);
  const [styleDetails, setStyleDetails] = useState([]);
  const [reportGenerating, setReportGenerating] = useState(false);
  const [picklistResponse, setPicklistResponse] = useState([]);


  const { sync_id, picklist_id, source } = useParams();
  const pendingCount = syncOrders.filter((o) => o.status === "pending").length;
  const shippedCount = syncOrders.filter((o) => o.status === "shipped").length;
  const alterCount = picklistRecords.filter((o) => o.status.toLowerCase() === "alter").length;
  const qrAlterCount = syncOrders.filter((o) => o.status === "shipped")?.length;
  const noFabricCount = picklistRecords.filter((o) => o.status.toLowerCase() === "no fabric").length;

  const RAW_STOCK_URL = "https://raw-material-backend.onrender.com";
  const PICKLIST_STATUS_UPDATE = "https://picklist-backend.onrender.com/api/v1/alteration/update_cutting";
  // const RAW_STOCK_URL = "http://localhost:5000";

  // ************************************ stock update code here **********************************************
  const fetchStock = async () => {
    setServiceLoading(true)
    try {
      const response = await rawMaterialService.getStock();
      setStock(response.data);
      // console.log("Stock fetched successfully! ", response.data)
    } catch (error) {
      console.log(`Failed to fetch stock details :: error ${error?.message}`);
    } finally {
      setServiceLoading(false);
    }
  }


  const fetchStyleDetails = async () => {
    setServiceLoading(true);
    try {
      const response = await rawMaterialService.getStyleDetails();
      setStyleDetails(response.data);
      // console.log("style details", response.data);
    } catch (error) {
      console.log(`Failed to fetch style details error :: ${error?.message}`);
    } finally {
      setServiceLoading(false);
    }
  }


  useEffect(() => {
    fetchStyleDetails();
    fetchStock();
  }, []);



  // ******************** fetch orders *************************************************

  const mergeByStyleAndSize = (arr1, arr2) => {
    const map = {};

    // Step 1: Initialize map with order_id from arr2
    for (const order of arr2) {
      map[order.order_id] = { ...order, matched_items: [] };
    }

    // Step 2: Group arr2 by style_number + size for quick matching
    const groupedOrders = {};
    for (const order of arr2) {
      const key = `${order.style_number}_${order.size}`;
      if (!groupedOrders[key]) groupedOrders[key] = [];
      groupedOrders[key].push(order.order_id);
    }

    // Step 3: Distribute arr1 items across matching order_ids one by one
    const usedOrders = {}; // track next available order index per style+size

    for (const item of arr1) {
      const key = `${item.style_number}_${item.size}`;
      const orderIds = groupedOrders[key];


      if (orderIds && orderIds.length > 0) {
        // find which order_id to assign next
        const idx = usedOrders[key] || 0;
        const order_id = orderIds[idx % orderIds.length]; // round-robin
        map[order_id].matched_items.push(item);

        // move pointer for next time
        usedOrders[key] = idx + 1;
      } else {
        // unmatched
        map["unmatched"] = map["unmatched"] || [];
        map["unmatched"].push(item);
      }
    }
    return map;
  };


  const result = mergeByStyleAndSize(picklistRecords, syncOrders);
  // console.log(result);

  // ************************** update raw material  stock ***********************************

  const handleStockUpdate = async () => {

    setDownloading(true);
    try {
      const filteredRecord = syncOrders.filter((o) => o.status?.toLowerCase() === "pending");
      if (filteredRecord?.length === 0) return

      const res = await updateFabricStock(filteredRecord, styleDetails, stock, RAW_STOCK_URL, sync_id, picklist_id)
      // console.log("Stock updated :: ", res);
    } catch (error) {
      console.log(`Failed to update fabric details error ::`, error);
    }
    finally {
      setDownloading(false)
    }
  }

  const sizes = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'];


  // ************************* match child style number from googleSheet **********************************

  const matchedStyleWithCoordsStyle = (styleNumber) => {
    return coordsData[String(styleNumber)] || "NA"
  }



  const getSplitParentStyle = (styleNumber) => {
    return picklistRecords.find((r) => r.style_number === Number(styleNumber) && r.isSplit === "true")?.parentStyle || "NA"
  }


  const fetchGoogleSheetData = async () => {
    setPatternLoading(true);
    try {
      const response = await fetchstyleDetailsFromGoogleSheet();
      // console.log("Pattern details ", response);
      setGoogleSheetPatternData(response);
    } catch (error) {
      console.log("Failed to fetch googlesheet data error ", error);
    }
    finally {
      setPatternLoading(false)
    }
  }

  useEffect(() => {
    fetchGoogleSheetData();
  }, [])


  // ********************************** update picklist_history *********************************
  const picklist_update = async () => {
    setDownloading(true);
    try {
      const filteredRecord = syncOrders.filter((o) => o.status?.toLowerCase() === "pending");
      if (!filteredRecord?.length > 0) {
        alert("No styles found for update accessory stock.");
        return
      }

      console.log(filteredRecord)
      const styleNumbers = filteredRecord.map((style) => style.style_number);
      await UPDATE_ACCESSORY_STOCK(picklist_id, styleNumbers);
    } catch (error) {
      console.log("Failed to update accessroy stock error :: ", error);
    } finally {
      setDownloading(false);
    }

    await handleStockUpdate();

  }

  // ******************************** UPDATE ALTERATION CUTTING STATUS **********************************

  const updateAlterationCuttingStatus = async (id) => {
    try {
      const response = await axios.put(PICKLIST_STATUS_UPDATE, { picklist_id: Number(id) });
      console.log(`Picklist alteration status updated`);
    } catch (error) {
      console.log(`Failed to update alteration cutting list error :: ${error}`);
    }
  }




  // const exportToPDF = (data, patternData, fileName = 'Cutting_List') => {
  const exportToPDF = async (data, googleSheetPatternData, fileName = 'Cutting_List') => {
    // handleStockUpdate();
    // await picklist_update(picklist_id);



    const summaryMap = {};

    data
      // .filter((o) => o?.status?.toLowerCase()?.includes("cutting") || o?.status?.toLowerCase()?.includes("pending"))
      .filter((o) => o?.status?.toLowerCase()?.includes("pending"))
      .forEach(order => {
        const style = Number(order.style_number);
        const size = order.size;
        // const patternInfo = patternData.find(p => p.style_number === style) || {};
        const patternInfo = googleSheetPatternData.find(p => Number(p.style_number) === style) || {};
        // console.log("Matched details", patternInfo)
        const pattern = patternInfo.pattern_number || 'NA';
        const styleType = patternInfo.style_type || 'NA';
        // const styleParent = matchedStyleWithCoordsStyle(order.style_number) !== "NA" ? matchedStyleWithCoordsStyle(order.style_number) : "";
        const styleParent = getSplitParentStyle(order.style_number) !== "NA" ? getSplitParentStyle(order.style_number) : "";
        const key = `${pattern}-${style}`;

        if (!summaryMap[key]) {
          summaryMap[key] = {
            '#Pattern': pattern,
            'Style': style,
            'Co-ord': styleParent,
            'Style Type': styleType,
            ...Object.fromEntries(sizes.map(size => [size, 0])),
            'Total': 0
          };
        }

        if (summaryMap[key][size] !== undefined) {
          summaryMap[key][size]++;
          summaryMap[key]['Total']++;
        }
      });


    // ✅ Custom sort (Non-Co-ord first by pattern, Co-ord last by Co-ord style)
    const sortedData = Object.values(summaryMap).sort((a, b) => {
      const aHasCoord = a['Co-ord'] ? 1 : 0;
      const bHasCoord = b['Co-ord'] ? 1 : 0;

      // अगर एक Co-ord है और दूसरा नहीं है → non-Co-ord पहले
      if (aHasCoord !== bHasCoord) {
        return aHasCoord - bHasCoord;
      }

      // ✅ Non-Co-ord rows → pattern से descending
      if (!aHasCoord && !bHasCoord) {
        const patternA = isNaN(a['#Pattern']) ? a['#Pattern'] : Number(a['#Pattern']);
        const patternB = isNaN(b['#Pattern']) ? b['#Pattern'] : Number(b['#Pattern']);

        if (patternA > patternB) return -1;
        if (patternA < patternB) return 1;
        return 0;
      }

      // ✅ Co-ord rows → Co-ord style से ascending
      if (aHasCoord && bHasCoord) {
        const coordA = Number(a['Co-ord']) || 0;
        const coordB = Number(b['Co-ord']) || 0;

        return coordA - coordB; // ascending
      }

      return 0;
    });

    // Prepare table data
    const tableData = sortedData.map(row => ([
      row['#Pattern'],
      row['Style'],
      row['Co-ord'],
      row['Style Type'],
      ...sizes.map(size => row[size] || ""),
      row['Total']
    ]));

    // ✅ Grand total row (fix)
    const totalRow = [
      'Grand Total', '', '', '', // 4 fixed columns
      ...sizes.map(size => {
        return tableData.reduce((sum, row) => sum + (parseInt(row[sizes.indexOf(size) + 4]) || 0), 0);
      }),
      tableData.reduce((sum, row) => sum + (parseInt(row[sizes.length + 4]) || 0), 0)
    ];

    tableData.push(totalRow);


    // Create PDF
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text(`${data[0]?.channel} Cutting List Report`, 105, 15, { align: 'center' });
    doc.setFontSize(10);
    doc.text(`Date: ${new Date().toLocaleString()}`, 105, 22, { align: 'center' });

    autoTable(doc, {
      startY: 30,
      head: [['#Pattern', 'Style', 'Co-ord', 'Style Type', ...sizes, 'Total']],
      body: tableData,
      styles: { halign: 'center', lineWidth: 0.1, lineColor: 10 },
      headStyles: { fillColor: [52, 73, 94], textColor: [255, 255, 255] },
    });

    doc.save(`${fileName}_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const exportSpecialStatusToPDF = (data, status, fileName) => {
    const filteredData = data.filter((o) => o?.status?.toLowerCase() === status.toLowerCase());

    if (filteredData.length === 0) {
      alert(`No ${status} orders found`);
      return;
    }

    // Prepare table data with only required fields
    const tableData = filteredData.map(order => ([
      order.channel || 'NA',
      order.picklist_id || '',
      order.style_number || '',
      order.size || ''
    ]));

    // Create PDF
    const doc = new jsPDF();
    doc.setFontSize(14);
    doc.text(`${status} Report`, 105, 15, { align: 'center' });
    doc.setFontSize(10);
    doc.text(`Date: ${new Date().toLocaleDateString()}`, 105, 22, { align: 'center' });

    autoTable(doc, {
      startY: 30,
      head: [['Channel', 'Picklist ID', 'Style Number', 'Size']],
      body: tableData,
      styles: { halign: 'center', lineWidth: 0.1, lineColor: 10 },
      headStyles: { fillColor: [52, 73, 94], textColor: [255, 255, 255] },
    });

    doc.save(`${fileName}_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  // QR Code Sheet
  const downloadQRCodeSheet = async () => {
    // await fetchReport(picklist_id);
    await picklist_update(picklist_id);
    await updateAlterationCuttingStatus(picklist_id);
    // const foundOrders = syncOrders?.length > 0
    //   ? syncOrders.filter((order) => order.status?.toLowerCase().includes("pending"))
    //   : [];

    const foundOrders = syncOrders?.length > 0
      ? syncOrders.filter((order) => order.status?.toLowerCase().includes("pending"))
      : [];



    if (foundOrders.length === 0) {
      alert('No found orders available for MRP tags');
      return;
    }

    // Sort orders by style_number in descending order
    foundOrders.sort((a, b) => {
      const styleA = String(a.style_number || '').toLowerCase();
      const styleB = String(b.style_number || '').toLowerCase();
      return styleB.localeCompare(styleA);
    });

    const headers = [
      "Channel", "Style Number", "Size", "Color", "Brand", "Date", "Pattern#",
      "Style Type", "Style Name", "Style 1", "Style 2", "Accessory 1",
      "Accessory 2", "Wash Care", "(Do not touch) Order Id", "image 100x100 qr image"
    ];

    const csvRows = [headers.join(',')];
    let data = mergeByStyleAndSize(picklistRecords, syncOrders);

    foundOrders.forEach(order => {
      // const pattern = patternData.find((o) => o.style_number == order.style_number) || {};
      const pattern = googleSheetPatternData.find((o) => Number(o.style_number) === (order.style_number)) || {};
      const row = [
        `"${order.channel || 'NA'}"`,
        `"${order.style_number || ''}"`,
        `"${order.size || ''}"`,
        `"${pattern.color || "Other"}"`,
        // `${order.brand || 'Qurvii'}`,
        `(${data[order.order_id]?.matched_items[0]?.brand || ""})`,
        `"${order.created_at || new Date().toLocaleString()}"`,
        `"${pattern.pattern_number || "NA"}"`,
        `"${pattern.style_type || "NA"}"`,
        `"${pattern.style_name || "Qurvii Products"}"`,
        `${getSplitParentStyle(order.style_number) !== "NA" ? getSplitParentStyle(order.style_number) : ""}`,
        `"${pattern.style_2 || ""}"`,
        `${pattern.accessory1 || ""}`,
        `${pattern.accessory2 || ""}`,
        `"${pattern.wash_care || ""}"`,
        `"${order.order_id || ''}"`,
        `"https://quickchart.io/qr?text=${order.order_id || ''}"`
      ];
      csvRows.push(row.join(','));
    });

    const csvContent = csvRows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `QR_CODE_SHEET${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ******************************** ALTERATION QR CODE GENERATION *****************************************
  const downloadAlterationQRCodeSheet = async () => {
    const foundOrders = syncOrders?.length > 0
      ? syncOrders.filter((order) => order.status?.toLowerCase().includes("shipped"))
      : [];



    if (foundOrders.length === 0) {
      alert('No found orders available for QR CODES');
      return;
    }

    // Sort orders by style_number in descending order
    foundOrders.sort((a, b) => {
      const styleA = String(a.style_number || '').toLowerCase();
      const styleB = String(b.style_number || '').toLowerCase();
      return styleB.localeCompare(styleA);
    });

    const headers = [
      "Channel", "Style Number", "Size", "Color", "Brand", "Date", "Pattern#",
      "Style Type", "Style Name", "Style 1", "Style 2", "Accessory 1",
      "Accessory 2", "Wash Care", "(Do not touch) Order Id", "image 100x100 qr image"
    ];

    const csvRows = [headers.join(',')];
    let data = mergeByStyleAndSize(picklistRecords, syncOrders);

    foundOrders.forEach(order => {
      // const pattern = patternData.find((o) => o.style_number == order.style_number) || {};
      const pattern = googleSheetPatternData.find((o) => Number(o.style_number) === (order.style_number)) || {};
      const row = [
        `"${order.channel || 'NA'} [ ALTER ]"`,
        `"${order.style_number || ''}"`,
        `"${order.size || ''}"`,
        `"${pattern.color || "Other"}"`,
        // `${order.brand || 'Qurvii'}`,
        `(${data[order.order_id]?.matched_items[0]?.brand || ""})`,
        `"${order.created_at || new Date().toLocaleString()}"`,
        `"${pattern.pattern_number || "NA"}"`,
        `"${pattern.style_type || "NA"}"`,
        `"${pattern.style_name || "Qurvii Products"}"`,
        `${getSplitParentStyle(order.style_number) !== "NA" ? getSplitParentStyle(order.style_number) : ""}`,
        `"${pattern.style_2 || ""}"`,
        `${pattern.accessory1 || ""}`,
        `"${pattern.accessory2 || ""}"`,
        `"${pattern.wash_care || ""}"`,
        `"${order.order_id || ''}"`,
        `"https://quickchart.io/qr?text=${order.order_id || ''}"`
      ];
      csvRows.push(row.join(','));
    });

    const csvContent = csvRows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `ALTER_QR_CODE_SHEET${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };



  const downloadMRPTags = async (status, dataSource) => {
    let foundOrders;

    if (status?.toLowerCase().trim() === 'alter' || status?.toLowerCase().trim() === 'no fabric') {
      const confirm = window.confirm(`Are you sure want to sync and download MRT tag of [ ${status.toUpperCase()} ] styles`)
      if (!confirm) {
        return
      }
      try {
        // Assuming syncOrdersToNocoDb is an async function that returns the synced orders
        const alterData = dataSource.filter((o) => o?.status.toLowerCase().includes(`${status}`));
        const response = await syncOrdersToNocoDb(alterData, googleSheetPatternData);
        setAlterSyncOrder(response);
        // console.log(response.all_orders)
        foundOrders = response?.all_orders;


      } catch (error) {
        console.error("Error syncing orders:", error);
        foundOrders = dataSource.filter(
          (o) => o?.status?.toLowerCase() === status?.toLowerCase()
        );
      }
    } else {
      foundOrders = dataSource.filter(
        (o) => o?.status?.toLowerCase() === status?.toLowerCase()
      );
    }

    if (!foundOrders || foundOrders.length === 0) {
      alert(`No orders found with status "${status}"`);
      return;
    }

    // Sort the foundOrders by style_number in descending order
    foundOrders.sort((a, b) => {
      const styleA = String(a.style_number || '');
      const styleB = String(b.style_number || '');
      return styleB.localeCompare(styleA);
    });

    const headers = [
      "Channel", "Style Number", "Size", "Color", "Brand", "Date", "Pattern#",
      "Style Type", "Style Name", "Style 1", "Style 2", "Accessory 1",
      "Accessory 2", "Wash Care", "(Do not touch) Order Id", "image 100x100 qr image", "(Do not touch) Order Id"
    ];

    const csvRows = [headers.join(',')];

    foundOrders.forEach(order => {
      const pattern = googleSheetPatternData.find(
        (p) => Number(p.style_number) === Number(order.style_number)
      ) || {};




      const row = [
        `"${order.channel || 'NA'}"`,
        `"${order.style_number || ''}"`,
        `"${order.size || ''}"`,
        `"${pattern.color || "Other"}"`,
        `${order.brand || 'Qurvii'}`,
        `"${order.created_at || new Date().toLocaleString()}"`,
        `"${pattern.pattern_number || "NA"}"`,
        `"${pattern.style_type || "NA"}"`,
        `"${pattern.style_name || "Qurvii Products"}"`,
        `"${pattern.style_1 || ""}"`,
        `"${pattern.style_2 || ""}"`,
        `${pattern.accessory1 || ""}`,
        `"${pattern.accessory2 || ""}"`,
        `"${pattern.wash_care || ""}"`,
        `"${order.order_id || ''}"`,
        `"https://quickchart.io/qr?text=${order.order_id || ''}"`,
        `"${order.order_id || ''}"`,
      ];


      csvRows.push(row.join(','));
    });

    const csvContent = csvRows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `MRP_Tags_AND_QR_CODE_SHHEET${status}_${new Date().toISOString().split('T')[0]}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };




  if (loading || serviceLoading) {
    return <p className='text-center mt-20 animate-pulse'>loading...</p>
  }

  if (downloading || reportGenerating) {
    return <p className='text-center mt-20 animate-pulse'>processing...</p>
  }



  return (
    <div className="bg-white p-6 mt-15 rounded-lg shadow-sm border border-gray-100">
      <div className="mb-8">
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Reports</h3>
        <div className="space-y-3">
          {/* Cutting Summary Button */}
          <button
            // onClick={() => exportToPDF(syncOrders, patternData, "Cutting Summary")}
            onClick={() => exportToPDF(syncOrders, googleSheetPatternData, "Cutting Summary")}
            className="w-full flex items-center justify-between px-4 py-3 bg-yellow-50 border border-yellow-100 text-yellow-800 rounded-lg hover:bg-yellow-100 transition-colors duration-200 text-sm font-medium"
          >
            <span>Cutting Summary</span>
            <div className="flex items-center gap-2">
              <span className="bg-yellow-100 text-yellow-800 px-2 py-1 rounded-full text-xs">
                {/* {pendingCount} */}
                {syncOrders.filter((r) => r.status?.toLowerCase() === "pending")?.length}
              </span>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-yellow-600" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
              </svg>
            </div>
          </button>

          {/* MRP Tags Dropdown */}
          <div className="relative">
            <button
              onClick={() => setShowDropdown(!showDropdown)}
              className="w-full flex items-center justify-between px-4 py-3 bg-green-50 border border-green-100 text-green-800 rounded-lg hover:bg-green-100 transition-colors duration-200 text-sm font-medium"
            >
              <span>Download Tags</span>
              <div className="flex items-center gap-2">
                <span className="bg-green-100 text-green-800 px-2 py-1 rounded-full text-xs">
                  Cutting: {pendingCount}
                </span>
                <span className="bg-blue-100 text-blue-800 px-2 py-1 rounded-full text-xs">
                  Shipped: {shippedCount}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className={`h-5 w-5 text-green-600 transition-transform duration-200 ${showDropdown ? 'rotate-180' : ''}`}
                  viewBox="0 0 20 20"
                  fill="currentColor"
                >
                  <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </div>
            </button>

            {showDropdown && (
              <div className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
                <ul className="py-1">
                  <li
                    onClick={() => {
                      downloadMRPTags('pending', syncOrders);
                      setShowDropdown(false);
                    }}
                    className="px-4 py-2 hover:bg-gray-50 cursor-pointer flex justify-between items-center text-sm"
                  >
                    <span>Cutting Tags</span>
                    <span className="bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded-full text-xs">
                      {pendingCount}
                    </span>
                  </li>
                  <li
                    onClick={() => {
                      downloadMRPTags('shipped', syncOrders);
                      setShowDropdown(false);
                    }}
                    className="px-4 py-2 hover:bg-gray-50 cursor-pointer flex justify-between items-center text-sm"
                  >
                    <span>Shipped Tags</span>
                    <span className="bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full text-xs">
                      {shippedCount}
                    </span>
                  </li>
                </ul>
              </div>
            )}
          </div>

          {/* QR Code Sheet Button */}

          <button
            onClick={downloadQRCodeSheet}
            className={` w-full flex items-center justify-between px-4 py-3 bg-purple-50 border border-purple-100 text-purple-800 rounded-lg hover:bg-purple-100 transition-colors duration-200 text-sm font-medium`}
          >
            <span>QR Code Sheet</span>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-purple-600" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>




        </div>
      </div>

      {/* Special Status Section */}
      <div className="mb-8">
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Special Status</h3>
        <div className="space-y-2">
          {/* ************ alter qr code ********************* */}
          {source === "alter" && (
            <button
              onClick={downloadAlterationQRCodeSheet}
              className="w-full flex items-center justify-between px-4 py-3 bg-orange-500 border border-red-100 text-white rounded-lg hover:bg-orange-600 cursor-pointer transition-colors duration-200 text-sm font-medium"
            >
              <span>Alter QR CODE</span>
              <div className="flex items-center gap-2">
                <span className="bg-red-100 text-red-800 px-2 py-1 rounded-full text-xs">
                  {qrAlterCount}
                </span>
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-red-600" viewBox="0 0 20 20" fill="currentColor">
                  <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
                </svg>
              </div>
            </button>
          )}

          <button
            onClick={() => exportSpecialStatusToPDF(picklistRecords, 'alter', 'Alter_Report')}
            className="w-full flex items-center justify-between px-4 py-3 bg-red-50 border border-red-100 text-red-800 rounded-lg hover:bg-red-100 transition-colors duration-200 text-sm font-medium"
          >
            <span>Alter Report (PDF)</span>
            <div className="flex items-center gap-2">
              <span className="bg-red-100 text-red-800 px-2 py-1 rounded-full text-xs">
                {alterCount}
              </span>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-red-600" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
              </svg>
            </div>
          </button>


          <button
            onClick={() => exportSpecialStatusToPDF(picklistRecords, 'no fabric', 'No_Fabric_Report')}
            className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 border border-gray-100 text-gray-800 rounded-lg hover:bg-gray-100 transition-colors duration-200 text-sm font-medium"
          >
            <span>No Fabric Report (PDF)</span>
            <div className="flex items-center gap-2">
              <span className="bg-gray-100 text-gray-800 px-2 py-1 rounded-full text-xs">
                {noFabricCount}
              </span>
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-600" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clipRule="evenodd" />
              </svg>
            </div>
          </button>

          {/* <button
            onClick={() => downloadMRPTags('alter', picklistRecords)}
            className="w-full flex items-center justify-between px-4 py-3 bg-orange-50 border border-orange-100 text-orange-800 rounded-lg hover:bg-orange-100 transition-colors duration-200 text-sm font-medium"
          >
            <span>Alter Tags (CSV)</span>
            <span className="bg-orange-100 text-orange-800 px-2 py-1 rounded-full text-xs">
              {alterCount}
            </span>
          </button> */}



          <button
            onClick={() => downloadMRPTags('no fabric', picklistRecords)}
            className="w-full flex items-center justify-between px-4 py-3 bg-blue-50 border border-blue-100 text-blue-800 rounded-lg hover:bg-blue-100 transition-colors duration-200 text-sm font-medium"
          >
            <span>No Fabric Tags (CSV)</span>
            <span className="bg-blue-100 text-blue-800 px-2 py-1 rounded-full text-xs">
              {noFabricCount}
            </span>
          </button>

        </div>
      </div>

      {/* Upload Options */}
      <div>
        <h3 className="text-lg font-semibold text-gray-800 mb-4">Upload</h3>
        {/* <div>
          <button
            onClick={handleStockUpdate}
            className='bg-red-400 py-2 px-4 rounded'>Test</button>
        </div> */}
        <UploadOptions />
      </div>
    </div>
  );
};

export default SideBar;